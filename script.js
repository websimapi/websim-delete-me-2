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
        .force("link", d3.forceLink(links).id(d => d.id).distance(70).strength(0.5))
        .force("charge", d3.forceManyBody().strength(-150)) // Repulsion force
        .force("center", d3.forceCenter(0, 0).strength(0.1)) // Centering force
        .force("collision", d3.forceCollide().radius(d => getNodeRadius(d) + 5)); // Prevent overlap

    // --- SVG Element Creation ---
    const svg = svgElement.append("g"); // Group for zooming/panning

    // Arrowhead definition
    svg.append("defs").append("marker")
        .attr("id", "arrowhead")
        .attr("viewBox", "-0 -5 10 10")
        .attr("refX", 20) // Position arrowhead at the end of the line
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
        .attr("marker-end", "url(#arrowhead)"); // Add arrowhead

    const node = svg.append("g")
        .attr("class", "nodes")
        .selectAll("circle")
        .data(nodes)
        .join("circle")
        .attr("r", getNodeRadius)
        .attr("class", d => `node ${d.type || 'default'}`) // Add type as class
        .call(drag(simulation)); // Enable dragging

    const label = svg.append("g")
        .attr("class", "labels")
        .selectAll("text")
        .data(nodes)
        .join("text")
        .text(d => d.label)
        .attr("class", "node-label")
        .attr("dy", d => -getNodeRadius(d) - 4); // Position above node


    // --- Tooltip and Info Panel Logic ---
    node.on("mouseover", (event, d) => {
        tooltip.transition().duration(200).style("opacity", .9);
        tooltip.html(d.label)
               .style("left", (event.pageX + 10) + "px")
               .style("top", (event.pageY - 28) + "px");

        // Highlight connected links and nodes
        highlightConnections(d, true);

    }).on("mouseout", (event, d) => {
        tooltip.transition().duration(500).style("opacity", 0);
         if (!d3.select(event.currentTarget).classed('selected')) {
            highlightConnections(d, false);
         }
    }).on("click", (event, d) => {
        // Remove selection from previously selected node
        node.classed("selected", false);
        // Select the current node
        d3.select(event.currentTarget).classed("selected", true);

        // Keep highlights for selected node
        link.classed('highlighted', false); // Clear previous highlights
        highlightConnections(d, true); // Highlight connections for the clicked node


        // Update info panel
        infoPanel.html(`
            <h3>${d.label}</h3>
            <p><strong>Type:</strong> ${d.type || 'N/A'}</p>
            ${d.description ? `<p><strong>Description:</strong> ${d.description}</p>` : ''}
            ${d.parent ? `<p><strong>Part of:</strong> ${nodeMap.get(d.parent)?.label || d.parent}</p>` : ''}
            ${renderConnections(d, 'Connections To:', d.connections, nodeMap)}
            ${renderConnections(d, 'Connections From:', findIncomingConnections(d.id, links), nodeMap)}
             ${renderConnections(d, 'Children:', d.children, nodeMap)}
        `);
        d3.select("#node-info h2").text("Node Details"); // Reset title
    });

    function highlightConnections(selectedNode, highlight) {
         link.classed('highlighted', l => highlight && (l.source === selectedNode || l.target === selectedNode));

         // Optional: highlight connected nodes as well
         // node.style('opacity', n => highlight ? (isConnected(selectedNode, n) ? 1 : 0.3) : 1);
    }

    // Helper to check connection (used if highlighting connected nodes)
    function isConnected(nodeA, nodeB) {
        return links.some(l => (l.source === nodeA && l.target === nodeB) || (l.source === nodeB && l.target === nodeA)) || nodeA === nodeB;
     }


    function findIncomingConnections(nodeId, allLinks) {
        return allLinks.filter(l => l.target.id === nodeId).map(l => l.source.id);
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
        link
            .attr("x1", d => d.source.x)
            .attr("y1", d => d.source.y)
            .attr("x2", d => d.target.x)
            .attr("y2", d => d.target.y);

        node
            .attr("cx", d => d.x)
            .attr("cy", d => d.y);

        label
            .attr("x", d => d.x)
            .attr("y", d => d.y);
    });


    // --- Zooming and Panning ---
    const zoom = d3.zoom()
        .scaleExtent([0.1, 4]) // Zoom limits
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
             // Prevent node click event during drag
             event.sourceEvent.stopPropagation();
        }

        function dragged(event, d) {
            d.fx = event.x;
            d.fy = event.y;
        }

        function dragended(event, d) {
            if (!event.active) simulation.alphaTarget(0);
            d.fx = null;
            d.fy = null;
        }

        return d3.drag()
            .on("start", dragstarted)
            .on("drag", dragged)
            .on("end", dragended);
    }

    // --- Node Radius Function ---
    function getNodeRadius(node) {
        switch (node.type) {
            case 'root': return 15;
            case 'area': return 12;
            case 'region': return 8;
            case 'pathway': return 6;
            default: return 7;
        }
    }

     // Initial zoom to fit (optional, might need adjustment)
    // You might need a more sophisticated fit/center logic depending on graph size
    // const initialScale = 0.8;
    // const initialTranslate = [width / 2, height / 2];
    // svgElement.call(zoom.transform, d3.zoomIdentity.translate(initialTranslate[0], initialTranslate[1]).scale(initialScale));


}

drawBrainGraph();