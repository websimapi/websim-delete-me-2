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
        // Also create child-parent links for bidirectional relationship if needed,
        // but for visualization, parent -> child is usually sufficient.
        // Let's stick to parent -> child for now.
    });

     // 3. Combine all links
    const allLinks = [...connectionLinks, ...parentChildLinks];

    const nodes = data.nodes;

    const container = d3.select("#visualization-container");
    const svgElement = d3.select("#brain-graph");
    const infoPanel = d3.select("#info-content");
    const tooltip = d3.select("#tooltip");
    const copyButton = d3.select("#copy-data-button");
    let selectedNodeData = null; // Store selected node data for copy function

    // Get dimensions from container
    const containerRect = container.node().getBoundingClientRect();
    const infoPanelWidth = document.getElementById('node-info').offsetWidth;
    const width = containerRect.width - infoPanelWidth;
    const height = containerRect.height;

    svgElement.attr("width", width).attr("height", height);
    svgElement.attr("viewBox", [-width / 2, -height / 2, width, height]);


    // --- Simulation Setup ---
    // Use allLinks for the simulation force
    const simulation = d3.forceSimulation(nodes)
        .force("link", d3.forceLink(allLinks).id(d => d.id).distance(80).strength(link => link.type === 'parent_child' ? 0.4 : 0.7)) // Weaker strength for parent-child?
        .force("charge", d3.forceManyBody().strength(-200))
        .force("center", d3.forceCenter(0, 0).strength(0.1))
        .force("collision", d3.forceCollide().radius(d => getNodeRadius(d) + 8));


    // --- SVG Element Creation ---
    const svg = svgElement.append("g");

    // Arrowhead definition (remains the same)
    svg.append("defs").append("marker")
        .attr("id", "arrowhead")
        .attr("viewBox", "-0 -5 10 10")
        .attr("refX", 18) // Adjust based on node radius + desired spacing
        .attr("refY", 0)
        .attr("orient", "auto")
        .attr("markerWidth", 6)
        .attr("markerHeight", 6)
        .attr("xoverflow", "visible")
        .append("svg:path")
        .attr("d", "M 0,-5 L 10 ,0 L 0,5")
        .attr("fill", "#999")
        .style("stroke", "none");
    
    // --- Links ---
    const link = svg.append("g")
        .attr("class", "links")
        .selectAll("line")
        .data(allLinks) // Use allLinks here
        .join("line")
        // Add classes based on link type for styling
        .attr("class", d => `link link-type-${d.type || 'default'}`)
        .attr("marker-end", d => d.type !== 'parent_child' ? "url(#arrowhead)" : null); // Only add arrows to non-parent-child links initially? Or style differently?


    // --- Nodes --- (Node creation remains the same)
    const nodeGroup = svg.append("g")
        .attr("class", "nodes")
        .selectAll("g")
        .data(nodes)
        .join("g")
        .attr("class", d => `node-group node-type-${d.type || 'default'}`)
        .call(drag(simulation));

    // Invisible hover target circle (larger)
    nodeGroup.append("circle")
        .attr("r", d => getNodeRadius(d) + 5) // Slightly larger for easier hover
        .attr("class", "hover-target");

    // Visible node circle
    nodeGroup.append("circle")
        .attr("r", getNodeRadius)
        .attr("class", "visual-node");


    // --- Labels --- (Label creation remains the same)
    const label = svg.append("g")
        .attr("class", "labels")
        .selectAll("text")
        .data(nodes)
        .join("text")
        .text(d => d.label)
        .attr("class", "node-label")
        .attr("dy", d => `-${getNodeRadius(d) + 6}px`); // Position label above the node


    // --- Tooltip and Info Panel Logic ---
    // Attach events to the node group (mouseover, mouseout, click)
    nodeGroup.on("mouseover", (event, d) => {
        tooltip.transition().duration(200).style("opacity", .9);
        tooltip.html(d.label)
               .style("left", (event.pageX + 10) + "px")
               .style("top", (event.pageY - 28) + "px");

        // Highlight connections for hovered node using allLinks
        highlightConnections(d, true, allLinks);

    }).on("mouseout", (event, d) => {
        tooltip.transition().duration(500).style("opacity", 0);
         // Only remove highlight if the node is not selected
         if (!d3.select(event.currentTarget).classed('selected')) {
            highlightConnections(d, false, allLinks);
         }
    }).on("click", (event, d) => {
        const currentGroup = d3.select(event.currentTarget);
        const isSelected = currentGroup.classed("selected");

        // Deselect all nodes first
        nodeGroup.classed("selected", false);
        link.classed('highlighted', false).classed('fade', false); // Reset link states
        nodeGroup.style('opacity', 1); // Reset opacity before applying new selection
        selectedNodeData = null; // Clear previous selection data
        copyButton.style('display', 'none'); // Hide button

        if (!isSelected) {
            // Select the current node group
            currentGroup.classed("selected", true);
            selectedNodeData = d; // Store data of the selected node

            // Keep highlights for selected node using allLinks
            highlightConnections(d, true, allLinks);

            // Update info panel using allLinks
            const incomingIds = findIncomingConnections(d.id, allLinks); // Use allLinks
            const outgoingIds = findOutgoingConnections(d.id, allLinks); // Use allLinks

            infoPanel.html(`
                <h3>${d.label}</h3>
                <p><strong>ID:</strong> ${d.id}</p>
                <p><strong>Type:</strong> ${d.type || 'N/A'}</p>
                ${d.description ? `<p><strong>Description:</strong> ${d.description}</p>` : ''}
                ${d.parent ? `<p><strong>Parent:</strong> ${nodeMap.get(d.parent)?.label || d.parent}</p>` : ''}
                ${renderRelatedNodes('Inputs From:', incomingIds, nodeMap)}
                ${renderRelatedNodes('Outputs To:', outgoingIds, nodeMap)}
                ${/* Removed explicit children display as they are now part of Outputs To */ ''}
            `);
            d3.select("#node-info h2").text("Node Details");
            copyButton.style('display', 'block').classed('copied', false).text('Copy Node Data'); // Show and reset button

        } else {
             // If clicking already selected node, deselect it and clear panel
             highlightConnections(null, false, allLinks); // Reset highlights/opacity based on allLinks
             infoPanel.html('');
             d3.select("#node-info h2").text("Select a Node");
             copyButton.style('display', 'none'); // Hide button
             selectedNodeData = null;
        }
         // Prevent drag start from interfering with click
        event.stopPropagation();
    });

    // --- Copy Button Logic ---
    copyButton.on('click', () => {
        if (!selectedNodeData) return;

        // Prepare data for copying - use allLinks to derive inputs/outputs
        const dataToCopy = {
            id: selectedNodeData.id,
            label: selectedNodeData.label,
            type: selectedNodeData.type,
            description: selectedNodeData.description,
            parent: selectedNodeData.parent,
            // Children are implicitly included in outputs_to now via parent_child links
            // children: selectedNodeData.children || [],
            outputs_to: findOutgoingConnections(selectedNodeData.id, allLinks), // Use allLinks
            inputs_from: findIncomingConnections(selectedNodeData.id, allLinks), // Use allLinks
        };

        const jsonString = JSON.stringify(dataToCopy, null, 2); // Pretty print JSON

        navigator.clipboard.writeText(jsonString).then(() => {
            // Success feedback
            copyButton.text('Copied!');
            copyButton.classed('copied', true);
            setTimeout(() => {
                copyButton.text('Copy Node Data');
                copyButton.classed('copied', false);
            }, 1500); // Reset button text after 1.5 seconds
        }).catch(err => {
            console.error('Failed to copy data: ', err);
            // Optional: Show error feedback to user
             copyButton.text('Error Copying');
             setTimeout(() => {
                 copyButton.text('Copy Node Data');
             }, 1500);
        });
    });


    function highlightConnections(selectedNode, highlight, linksToUse) {
         const isAnythingSelected = !!d3.select('.node-group.selected').node();

        // Determine which node to base highlighting on
        const nodeToHighlight = highlight ? selectedNode : (isAnythingSelected ? d3.select('.node-group.selected').datum() : null);

        if (nodeToHighlight) {
            const connectedNodeIds = new Set([nodeToHighlight.id]); // Start with the node itself
            linksToUse.forEach(l => {
                if (l.source === nodeToHighlight) connectedNodeIds.add(l.target.id);
                if (l.target === nodeToHighlight) connectedNodeIds.add(l.source.id);
            });

            // Highlight relevant links
            link.classed('highlighted', l =>
                    (l.source === nodeToHighlight || l.target === nodeToHighlight))
                .classed('fade', l =>
                    !(l.source === nodeToHighlight || l.target === nodeToHighlight));

            // Adjust node opacity
            nodeGroup.style('opacity', n => connectedNodeIds.has(n.id) ? 1 : 0.2); // Use Set for efficiency

        } else {
            // No node selected or highlighted, reset all opacities and highlights
            nodeGroup.style('opacity', 1);
            link.classed('highlighted', false).classed('fade', false);
        }
    }

    // Helper to check connection is no longer needed with the Set approach in highlightConnections

    // --- Helper functions to find connections using allLinks ---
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
        // Use a Set to remove duplicates if a node is both child and connected otherwise
        const uniqueIds = [...new Set(relatedNodeIds)];
        let html = `<div class="section-title">${title}</div><ul>`;
        uniqueIds.forEach(connId => {
            const connectedNode = map.get(connId);
            html += `<li>${connectedNode ? connectedNode.label : connId} (${connId})</li>`; // Show label and ID
        });
        html += '</ul>';
        return html;
    }


    // --- Simulation Tick --- (remains the same)
    simulation.on("tick", () => {
        // Update link positions
        link
            .attr("x1", d => d.source.x)
            .attr("y1", d => d.source.y)
            .attr("x2", d => d.target.x)
            .attr("y2", d => d.target.y);

        // Update node group positions
        nodeGroup.attr("transform", d => `translate(${d.x},${d.y})`);

        // Update label positions (relative to group)
        label.attr("x", d => 0) // Centered horizontally by group transform
             .attr("y", d => 0); // Centered vertically by group transform (but offset by dy)

    });


    // --- Zooming and Panning --- (remains the same)
    const zoom = d3.zoom()
        .scaleExtent([0.1, 4])
        .on("zoom", (event) => {
            svg.attr("transform", event.transform);
        });

    svgElement.call(zoom);

    // --- Dragging --- (remains the same)
    function drag(simulation) {
        function dragstarted(event, d) {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
             // Prevent click event from firing after drag starts
             event.sourceEvent.stopPropagation();
        }

        function dragged(event, d) {
            d.fx = event.x;
            d.fy = event.y;
        }

        function dragended(event, d) {
            if (!event.active) simulation.alphaTarget(0);
            // Only release fixed position if the node is NOT selected after drag/click sequence
             const group = d3.select(this);
             // Check if the node associated with this group is the currently selected one
             const associatedNodeData = group.datum();
             if (!selectedNodeData || selectedNodeData.id !== associatedNodeData.id) {
                // Release fixed position only if it's not the selected node
                 d.fx = null;
                 d.fy = null;
             }
        }

        return d3.drag()
            .on("start", dragstarted)
            .on("drag", dragged)
            .on("end", dragended);
    }

    // --- Node Radius Function --- (remains the same)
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