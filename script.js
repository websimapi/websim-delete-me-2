import * as d3 from "d3";

// --- Websim Setup ---
// Ensure WebsimSocket is loaded before this script runs (added in index.html)
// @ts-ignore - Assume WebsimSocket is globally available via script tag
const room = new WebsimSocket();
// --- End Websim Setup ---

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
    const copyMyHistoryButton = d3.select("#copy-my-history-button"); // Renamed button

    let selectedNodeData = null; 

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

        // Log the click event to persistent storage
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
        } else {
            // Deselected the node
            d.fx = null; // Unfix position on deselect
            d.fy = null;
            highlightConnections(null, false, allLinks); // Clear highlights
            clearInfoPanel();
        }
        event.stopPropagation();
    });

    // --- History Management (Using WebsimSocket) ---

    async function addToHistory(nodeData, interactionType) {
        try {
            // Create a persistent record
            await room.collection('interaction_v1').create({
                type: interactionType,
                node_id: nodeData.id,
                node_label: nodeData.label,
                // username and created_at are added automatically
            });
            // No need to manually render, the subscription will handle it
        } catch (error) {
            console.error("Failed to save interaction:", error);
        }
    }

    // Function to render the history list from fetched data
    function updateHistoryList(interactions) {
        // getList() returns newest first, reverse for chronological display
        const chronologicalInteractions = interactions.slice().reverse();

        interactionHistoryList.selectAll("li").remove(); // Clear existing list items

        interactionHistoryList.selectAll("li")
            .data(chronologicalInteractions)
            .join("li")
            .attr('title', d => `User: ${d.username || 'Unknown'} at ${new Date(d.created_at).toLocaleString()}`) // Add tooltip with username and time
            .html(d => `
                <span class="history-avatar-container">
                    <img src="https://images.websim.ai/avatar/${d.username || 'default'}" alt="${d.username || '?'}" class="history-avatar"/>
                </span>
                <span class="history-details">
                    <span class="history-type">${d.type.toUpperCase()}:</span>
                    <span class="history-label">${d.node_label}</span>
                    <span class="history-id">(${d.node_id})</span>
                </span>
            `); // Using html to allow styling spans

        const listElement = interactionHistoryList.node();
        if (listElement) {
           listElement.scrollTop = listElement.scrollHeight; // Auto-scroll
        }

        updateHistoryButtons(); // Update button state based on potentially new data
    }

    // Subscribe to changes in the interaction collection
    room.collection('interaction_v1').subscribe(updateHistoryList);

    // Initial load of history
    updateHistoryList(room.collection('interaction_v1').getList());


    async function updateHistoryButtons() {
        try {
            const user = await room.getCurrentUser();
            const userInteractions = room.collection('interaction_v1').filter({ username: user.username }).getList();
            const hasUserHistory = userInteractions.length > 0;

            copyMyHistoryButton.property("disabled", !hasUserHistory);
            if (!hasUserHistory) {
                 copyMyHistoryButton.classed('copied', false).text('Copy My History');
            }
        } catch (error) {
            console.error("Error fetching current user for history buttons:", error);
            copyMyHistoryButton.property("disabled", true); // Disable if user fetch fails
        }
    }

    copyMyHistoryButton.on('click', async () => { // Renamed button listener
        try {
            const user = await room.getCurrentUser();
            const userInteractions = room.collection('interaction_v1').filter({ username: user.username }).getList();

            if (userInteractions.length === 0) return;

            // Format data for copying (include username, type, label, id, timestamp)
            const historyToCopy = userInteractions.map(item => ({
                username: item.username,
                type: item.type,
                node_id: item.node_id,
                node_label: item.node_label,
                timestamp: item.created_at
            }));

            const historyString = JSON.stringify(historyToCopy, null, 2);

            navigator.clipboard.writeText(historyString).then(() => {
                copyMyHistoryButton.text('My History Copied!');
                copyMyHistoryButton.classed('copied', true);
                setTimeout(() => {
                    copyMyHistoryButton.text('Copy My History');
                    copyMyHistoryButton.classed('copied', false);
                }, 1500);
            }).catch(err => {
                console.error('Failed to copy history: ', err);
                copyMyHistoryButton.text('Error Copying');
                 setTimeout(() => {
                     copyMyHistoryButton.text('Copy My History');
                 }, 1500);
            });
        } catch (error) {
            console.error("Error preparing history for copying:", error);
             copyMyHistoryButton.text('Error Getting User');
                 setTimeout(() => {
                     copyMyHistoryButton.text('Copy My History');
                 }, 1500);
        }
    });

    // --- End History Management ---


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
            // Log drag start to persistent storage
            addToHistory(d, 'drag_start');
            event.sourceEvent.stopPropagation(); // Prevent triggering click on drag start
        }

        function dragged(event, d) {
            d.fx = event.x;
            d.fy = event.y;
        }

        function dragended(event, d) {
            if (!event.active) simulation.alphaTarget(0);
            if (!selectedNodeData || selectedNodeData.id !== d.id) {
                 d.fx = null;
                 d.fy = null;
             }
             // Log drag end to persistent storage
             addToHistory(d, 'drag_end');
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

}

drawBrainGraph();