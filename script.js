import * as d3 from "d3";

async function drawBrainGraph() {
    const data = await d3.json("/brain.json");

    // Data processing: Ensure links reference node objects
    const nodeMap = new Map(data.nodes.map(node => [node.id, node]));

    const links = data.connections.map(link => ({
        source: nodeMap.get(link.from),
        target: nodeMap.get(link.to),
        type: link.type
    })).filter(link => link.source && link.target); // Filter out invalid links

    const nodes = data.nodes;

    const container = d3.select("#visualization-container");
    const svgElement = d3.select("#brain-graph");
    const infoPanel = d3.select("#info-content");
    const tooltip = d3.select("#tooltip");

    // Get dimensions from container
    const containerRect = container.node().getBoundingClientRect();
    const infoPanelWidth = document.getElementById('node-info').offsetWidth;
    const width = containerRect.width - infoPanelWidth;
    const height = containerRect.height;

    svgElement.attr("width", width).attr("height", height);
    svgElement.attr("viewBox", [-width / 2, -height / 2, width, height]);


    // --- Simulation Setup ---
    const simulation = d3.forceSimulation(nodes)
        .force("link", d3.forceLink(links).id(d => d.id).distance(80).strength(0.6)) 
        .force("charge", d3.forceManyBody().strength(-200)) 
        .force("center", d3.forceCenter(0, 0).strength(0.1)) 
        .force("collision", d3.forceCollide().radius(d => getNodeRadius(d) + 8)); 


    // --- SVG Element Creation ---
    const svg = svgElement.append("g"); 

    // Arrowhead definition 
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
        .data(links)
        .join("line")
        .attr("class", "link")
        .attr("marker-end", "url(#arrowhead)");

    // Create node groups
    const nodeGroup = svg.append("g")
        .attr("class", "nodes")
        .selectAll("g")
        .data(nodes)
        .join("g")
        .attr("class", d => `node-group node-type-${d.type || 'default'}`) 
        .call(drag(simulation)); 

    // Invisible hover target circle (larger)
    nodeGroup.append("circle")
        .attr("r", d => getNodeRadius(d) + 5) 
        .attr("class", "hover-target");

    // Visible node circle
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
        .attr("dy", "-0.3em"); 


    // --- Tooltip and Info Panel Logic ---
    // Attach events to the node group
    nodeGroup.on("mouseover", (event, d) => {
        tooltip.transition().duration(200).style("opacity", .9);
        tooltip.html(d.label)
               .style("left", (event.pageX + 10) + "px")
               .style("top", (event.pageY - 28) + "px");

        // Highlight connections for hovered node
        highlightConnections(d, true);

    }).on("mouseout", (event, d) => {
        tooltip.transition().duration(500).style("opacity", 0);
         // Only remove highlight if the node is not selected
         if (!d3.select(event.currentTarget).classed('selected')) {
            highlightConnections(d, false);
         }
    }).on("click", (event, d) => {
        const currentGroup = d3.select(event.currentTarget);
        const isSelected = currentGroup.classed("selected");

        // Deselect all nodes first
        nodeGroup.classed("selected", false);
        link.classed('highlighted', false); 

        if (!isSelected) {
            // Select the current node group
            currentGroup.classed("selected", true);

            // Keep highlights for selected node
            highlightConnections(d, true); 

            // Update info panel
            infoPanel.html(`
                <h3>${d.label}</h3>
                <p><strong>Type:</strong> ${d.type || 'N/A'}</p>
                ${d.description ? `<p><strong>Description:</strong> ${d.description}</p>` : ''}
                ${d.parent ? `<p><strong>Part of:</strong> ${nodeMap.get(d.parent)?.label || d.parent}</p>` : ''}
                ${renderConnections(d, 'Connections To:', findOutgoingConnections(d.id, links), nodeMap)}
                ${renderConnections(d, 'Connections From:', findIncomingConnections(d.id, links), nodeMap)}
                 ${renderConnections(d, 'Children:', d.children, nodeMap)}
            `);
            d3.select("#node-info h2").text("Node Details"); 
        } else {
             // If clicking already selected node, deselect it and clear panel
             highlightConnections(d, false); 
             infoPanel.html(''); 
             d3.select("#node-info h2").text("Select a Node"); 
        }
         // Prevent drag start from interfering with click
        event.stopPropagation();
    });

    function highlightConnections(selectedNode, highlight) {
        // Highlight links connected to the selected node
        link.classed('highlighted', l => highlight && (l.source === selectedNode || l.target === selectedNode));

         // Dim non-connected nodes and non-selected node itself if highlighting
         if (highlight) {
             nodeGroup.style('opacity', n => isConnected(selectedNode, n) ? 1 : 0.3);
             d3.select(nodeGroup.nodes().find(gn => d3.select(gn).datum() === selectedNode)) 
                 .style('opacity', 1); 
         } else {
             // Reset opacity if not highlighting (and nothing is selected)
             if (!d3.select('.node-group.selected').node()) {
                 nodeGroup.style('opacity', 1);
             } else {
                // If something else is selected, maintain its highlights
                const currentlySelectedNode = d3.select('.node-group.selected').datum();
                if (currentlySelectedNode) {
                     nodeGroup.style('opacity', n => isConnected(currentlySelectedNode, n) ? 1 : 0.3);
                     d3.select('.node-group.selected').style('opacity', 1);
                 } else {
                     nodeGroup.style('opacity', 1); 
                 }
             }
         }
    }

    // Helper to check connection (includes self-connection for opacity logic)
    function isConnected(nodeA, nodeB) {
        if (nodeA === nodeB) return true; 
        return links.some(l => (l.source === nodeA && l.target === nodeB) || (l.source === nodeB && l.target === nodeA));
     }


    function findIncomingConnections(nodeId, allLinks) {
        return allLinks.filter(l => l.target.id === nodeId).map(l => l.source.id);
    }
    // Added function to find outgoing connections for clarity in info panel
     function findOutgoingConnections(nodeId, allLinks) {
        return allLinks.filter(l => l.source.id === nodeId).map(l => l.target.id);
    }


     function renderConnections(node, title, connectionIds, map) {
        if (!connectionIds || connectionIds.length === 0) return '';
        let html = `<p><strong>${title}</strong></p><ul>`;
        connectionIds.forEach(connId => {
            const connectedNode = map.get(connId);
            html += `<li>${connectedNode ? connectedNode.label : connId}</li>`;
        });
        html += '</ul>';
        return html;
    }


    // --- Simulation Tick ---
    simulation.on("tick", () => {
        // Update link positions
        link
            .attr("x1", d => d.source.x)
            .attr("y1", d => d.source.y)
            .attr("x2", d => d.target.x)
            .attr("y2", d => d.target.y);

        // Update node group positions
        nodeGroup.attr("transform", d => `translate(${d.x},${d.y})`);

        // Update label positions (relative to group, already centered by transform)
    });


    // --- Zooming and Panning ---
    const zoom = d3.zoom()
        .scaleExtent([0.1, 4]) 
        .on("zoom", (event) => {
            svg.attr("transform", event.transform);
        });

    svgElement.call(zoom);

    // --- Dragging ---
    function drag(simulation) {
        function dragstarted(event, d) {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
        }

        function dragged(event, d) {
            d.fx = event.x;
            d.fy = event.y;
        }

        function dragended(event, d) {
            if (!event.active) simulation.alphaTarget(0);
            // Don't nullify fx/fy immediately on drag end if node was clicked
            // Let the click handler manage selection state.
            // If not selected after click logic, then release.
            const group = d3.select(this); 
             if (!group.classed('selected')) {
                 d.fx = null;
                 d.fy = null;
             }
        }

        return d3.drag()
            .on("start", dragstarted)
            .on("drag", dragged)
            .on("end", dragended);
    }

    // --- Node Radius Function ---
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