import * as d3 from "d3";

async function drawBrainGraph() {
    const data = await d3.json("/brain.json");

    // Data processing: Ensure links reference node objects
    const nodeMap = new Map(data.nodes.map(node => [node.id, node]));

    // 1. Create links from the 'connections' array
    const connectionLinks = data.connections.map(link => ({
        source: nodeMap.get(link.from),
        target: nodeMap.get(link.to),
        type: link.type || 'connection' // Add default type if missing
    })).filter(link => link.source && link.target); // Filter out invalid links

    // 2. Create implicit parent-child links
    const parentChildLinks = [];
    data.nodes.forEach(node => {
        if (node.children && node.children.length > 0) {
            const sourceNode = nodeMap.get(node.id);
            node.children.forEach(childId => {
                const targetNode = nodeMap.get(childId);
                if (sourceNode && targetNode) {
                    parentChildLinks.push({
                        source: sourceNode,
                        target: targetNode,
                        type: 'parent_child' // Specific type for styling/logic
                    });
                }
            });
        }
    });

     // 3. Combine all links
    const allLinks = [...connectionLinks, ...parentChildLinks];

    const nodes = data.nodes;

    const container = d3.select("#visualization-container");
    const svgElement = d3.select("#brain-graph");
    const infoPanel = d3.select("#info-content");
    const tooltip = d3.select("#tooltip");
    const nodeInfoContainer = d3.select("#node-info"); 
    const copyNodeDataButton = d3.select("#copy-node-data-button"); 
    const interactionHistoryList = d3.select("#history-list");
    const copyHistoryButton = d3.select("#copy-history-button");
    const clearHistoryButton = d3.select("#clear-history-button");

    let selectedNodeData = null; 
    let interactionHistory = []; // Will store { type, id, label, timestamp }

    const sidebarWidth = document.getElementById('sidebar').offsetWidth;
    const containerRect = container.node().getBoundingClientRect();
    const width = containerRect.width - sidebarWidth; 
    const height = containerRect.height;

    svgElement.attr("width", width).attr("height", height);
    svgElement.attr("viewBox", [-width / 2, -height / 2, width, height]);

    const simulation = d3.forceSimulation(nodes)
        .force("link", d3.forceLink(allLinks).id(d => d.id).distance(80).strength(link => link.type === 'parent_child' ? 0.4 : 0.7)) 
        .force("charge", d3.forceManyBody().strength(-200))
        .force("center", d3.forceCenter(0, 0).strength(0.1))
        .force("collision", d3.forceCollide().radius(d => getNodeRadius(d) + 8));

    const svg = svgElement.append("g");

    svg.append("defs").append("marker")
        .attr("id", "arrowhead")
        .attr("viewBox", "-0 -5 10 10")
        .attr("refX", 18) 
        .attr("refY", 0)
        .attr("orient", "auto")
        .attr("markerWidth", 6)
        .attr("markerHeight", 6)
        .attr("xoverflow", "visible")
        .append("svg:path")
        .attr("d", "M 0,-5 L 10 ,0 L 0,5")
        .attr("fill", "#999")
        .style("stroke", "none");

    const link = svg.append("g")
        .attr("class", "links")
        .selectAll("line")
        .data(allLinks) 
        .join("line")
        .attr("class", d => `link link-type-${d.type || 'default'}`)
        .attr("marker-end", d => d.type !== 'parent_child' ? "url(#arrowhead)" : null); 


    const nodeGroup = svg.append("g")
        .attr("class", "nodes")
        .selectAll("g")
        .data(nodes)
        .join("g")
        .attr("class", d => `node-group node-type-${d.type || 'default'}`)
        .call(drag(simulation));

    nodeGroup.append("circle")
        .attr("r", d => getNodeRadius(d) + 5) 
        .attr("class", "hover-target");

    nodeGroup.append("circle")
        .attr("r", getNodeRadius)
        .attr("class", "visual-node");

    const label = svg.append("g")
        .attr("class", "labels")
        .selectAll("text")
        .data(nodes)
        .join("text")
        .text(d => d.label)
        .attr("class", "node-label")
        .attr("dy", d => `-${getNodeRadius(d) + 6}px`); 


    nodeGroup.on("mouseover", (event, d) => {
        tooltip.transition().duration(200).style("opacity", .9);
        tooltip.html(d.label)
               .style("left", (event.pageX + 10) + "px")
               .style("top", (event.pageY - 28) + "px");

        highlightConnections(d, true, allLinks);

    }).on("mouseout", (event, d) => {
        tooltip.transition().duration(500).style("opacity", 0);
        if (!d3.select(event.currentTarget).classed('selected')) {
            highlightConnections(d, false, allLinks);
        }
    }).on("click", (event, d) => {
        const currentGroup = d3.select(event.currentTarget);
        const isSelected = currentGroup.classed("selected");

        // Always log the click event itself
        addToHistory(d, 'click');

        nodeGroup.classed("selected", false); // Deselect others
        nodeGroup.each(function() { // Reset drag fixing for all non-selected nodes
            const nodeData = d3.select(this).datum();
             if (nodeData !== d) { // Don't clear fx/fy for the currently clicked node yet
                 nodeData.fx = null;
                 nodeData.fy = null;
             }
        });
        link.classed('highlighted', false).classed('fade', false);
        nodeGroup.style('opacity', 1);
        selectedNodeData = null;
        copyNodeDataButton.style('display', 'none');

        if (!isSelected) {
            currentGroup.classed("selected", true);
            selectedNodeData = d;
            d.fx = d.x; // Fix position on select
            d.fy = d.y;

            highlightConnections(d, true, allLinks);

            updateInfoPanel(d, allLinks, nodeMap);
            copyNodeDataButton.style('display', 'block').classed('copied', false).text('Copy Node Data');

            // History is already added above

        } else {
            // Deselected the node
            d.fx = null; // Unfix position on deselect
            d.fy = null;
            highlightConnections(null, false, allLinks); // Clear highlights
            clearInfoPanel();
        }
        event.stopPropagation();
    });

    function addToHistory(nodeData, interactionType) {
        interactionHistory.push({
            type: interactionType,
            id: nodeData.id,
            label: nodeData.label,
            timestamp: new Date().toISOString() // Add timestamp
         });
        renderHistory();
        updateHistoryButtons();
    }

    function renderHistory() {
        interactionHistoryList.selectAll("li").remove();
        interactionHistoryList.selectAll("li")
            .data(interactionHistory)
            .join("li")
            // Display type along with label/id
            .html(d => `
                <span class="history-type">${d.type.toUpperCase()}:</span>
                <span class="history-label">${d.label}</span>
                <span class="history-id">(${d.id})</span>
            `); // Using html to allow styling spans

        const listElement = interactionHistoryList.node();
        if (listElement) {
           listElement.scrollTop = listElement.scrollHeight; // Auto-scroll
        }
    }

    function clearHistory() {
        interactionHistory = [];
        renderHistory();
        updateHistoryButtons();
    }

    function updateHistoryButtons() {
        const hasHistory = interactionHistory.length > 0;
        copyHistoryButton.property("disabled", !hasHistory);
        clearHistoryButton.property("disabled", !hasHistory);
        if(!hasHistory) {
             copyHistoryButton.classed('copied', false).text('Copy History');
        }
    }

    clearHistoryButton.on('click', clearHistory);

    copyHistoryButton.on('click', () => {
        if (interactionHistory.length === 0) return;

        const historyString = JSON.stringify(interactionHistory, null, 2);

        navigator.clipboard.writeText(historyString).then(() => {
            copyHistoryButton.text('History Copied!');
            copyHistoryButton.classed('copied', true);
            setTimeout(() => {
                copyHistoryButton.text('Copy History');
                copyHistoryButton.classed('copied', false);
            }, 1500);
        }).catch(err => {
            console.error('Failed to copy history: ', err);
            copyHistoryButton.text('Error Copying');
             setTimeout(() => {
                 copyHistoryButton.text('Copy History');
             }, 1500);
        });
    });

    function updateInfoPanel(d, linksToUse, map) {
        const incomingIds = findIncomingConnections(d.id, linksToUse);
        const outgoingIds = findOutgoingConnections(d.id, linksToUse);

        infoPanel.html(`
            <h3>${d.label}</h3>
            <p><strong>ID:</strong> ${d.id}</p>
            <p><strong>Type:</strong> ${d.type || 'N/A'}</p>
            ${d.description ? `<p><strong>Description:</strong> ${d.description}</p>` : ''}
            ${d.parent ? `<p><strong>Parent:</strong> ${map.get(d.parent)?.label || d.parent}</p>` : ''}
            ${renderRelatedNodes('Inputs From:', incomingIds, map)}
            ${renderRelatedNodes('Outputs To:', outgoingIds, map)}
        `);
        nodeInfoContainer.select("h2").text("Node Details"); 
    }

    function clearInfoPanel() {
         infoPanel.html('');
         nodeInfoContainer.select("h2").text("Select a Node");
         copyNodeDataButton.style('display', 'none');
         selectedNodeData = null; 
    }

    copyNodeDataButton.on('click', () => {
        if (!selectedNodeData) return;

        const dataToCopy = {
            id: selectedNodeData.id,
            label: selectedNodeData.label,
            type: selectedNodeData.type,
            description: selectedNodeData.description,
            parent: selectedNodeData.parent,
            outputs_to: findOutgoingConnections(selectedNodeData.id, allLinks),
            inputs_from: findIncomingConnections(selectedNodeData.id, allLinks),
        };

        const jsonString = JSON.stringify(dataToCopy, null, 2);

        navigator.clipboard.writeText(jsonString).then(() => {
            copyNodeDataButton.text('Node Data Copied!');
            copyNodeDataButton.classed('copied', true);
            setTimeout(() => {
                copyNodeDataButton.text('Copy Node Data');
                copyNodeDataButton.classed('copied', false);
            }, 1500);
        }).catch(err => {
            console.error('Failed to copy node data: ', err);
            copyNodeDataButton.text('Error Copying');
             setTimeout(() => {
                 copyNodeDataButton.text('Copy Node Data');
             }, 1500);
        });
    });

    function highlightConnections(selectedNode, highlight, linksToUse) {
        const isAnythingSelected = !!d3.select('.node-group.selected').node();
        const nodeToHighlight = highlight ? selectedNode : (isAnythingSelected ? d3.select('.node-group.selected').datum() : null);

        if (nodeToHighlight) {
            const connectedNodeIds = new Set([nodeToHighlight.id]);
            linksToUse.forEach(l => {
                if (l.source === nodeToHighlight) connectedNodeIds.add(l.target.id);
                if (l.target === nodeToHighlight) connectedNodeIds.add(l.source.id);
            });

            link.classed('highlighted', l => (l.source === nodeToHighlight || l.target === nodeToHighlight))
                .classed('fade', l => !(l.source === nodeToHighlight || l.target === nodeToHighlight));

            nodeGroup.style('opacity', n => connectedNodeIds.has(n.id) ? 1 : 0.2);

        } else {
            nodeGroup.style('opacity', 1);
            link.classed('highlighted', false).classed('fade', false);
        }
    }

    function findIncomingConnections(nodeId, linksToUse) {
        return linksToUse
            .filter(l => l.target.id === nodeId)
            .map(l => l.source.id);
    }

    function findOutgoingConnections(nodeId, linksToUse) {
        return linksToUse
            .filter(l => l.source.id === nodeId)
            .map(l => l.target.id);
    }

    function renderRelatedNodes(title, relatedNodeIds, map) {
        if (!relatedNodeIds || relatedNodeIds.length === 0) return '';
        const uniqueIds = [...new Set(relatedNodeIds)];
        let html = `<div class="section-title">${title}</div><ul>`;
        uniqueIds.forEach(connId => {
            const connectedNode = map.get(connId);
            html += `<li>${connectedNode ? connectedNode.label : connId} (${connId})</li>`;
        });
        html += '</ul>';
        return html;
    }

    simulation.on("tick", () => {
        link
            .attr("x1", d => d.source.x)
            .attr("y1", d => d.source.y)
            .attr("x2", d => d.target.x)
            .attr("y2", d => d.target.y);

        nodeGroup.attr("transform", d => `translate(${d.x},${d.y})`);

        label.attr("x", 0)
             .attr("y", 0);
    });

    const zoom = d3.zoom()
        .scaleExtent([0.1, 4])
        .on("zoom", (event) => {
            svg.attr("transform", event.transform);
        });
    svgElement.call(zoom);

    function drag(simulation) {
        function dragstarted(event, d) {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
            addToHistory(d, 'drag_start'); // Log drag start
            event.sourceEvent.stopPropagation(); // Prevent triggering click on drag start
        }

        function dragged(event, d) {
            d.fx = event.x;
            d.fy = event.y;
            // Avoid logging every single drag event for performance,
            // just log start and end. If needed, could add throttled logging here.
        }

        function dragended(event, d) {
            if (!event.active) simulation.alphaTarget(0);
            // Only unfix if the node is NOT currently selected
            if (!selectedNodeData || selectedNodeData.id !== d.id) {
                 d.fx = null;
                 d.fy = null;
             }
            // If it IS selected, fx/fy remain set from the click handler
             addToHistory(d, 'drag_end'); // Log drag end
        }

        return d3.drag()
            .on("start", dragstarted)
            .on("drag", dragged)
            .on("end", dragended);
    }

    function getNodeRadius(node) {
        switch (node.type) {
            case 'root': return 18;
            case 'area': return 14;
            case 'region': return 10;
            case 'pathway': return 8;
            default: return 9;
        }
    }

    updateHistoryButtons(); // Initialize button states

}

drawBrainGraph();