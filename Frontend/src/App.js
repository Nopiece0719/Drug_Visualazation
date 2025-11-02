import React, { useRef, useEffect, useState, useCallback } from 'react';
import * as d3 from 'd3';
import './App.css';

function App() {
  const svgRef = useRef(null);
  const gRef = useRef(null);
  const tooltipRef = useRef(null);
  const fileInputRef = useRef(null);
  
  const [rawEdges, setRawEdges] = useState([]);
  const [nodes, setNodes] = useState([]);
  const [links, setLinks] = useState([]);
  const [minConf, setMinConf] = useState(0.5);
  const [maxEdges, setMaxEdges] = useState(2000);
  const [edgeAgg, setEdgeAgg] = useState('count');
  const [searchQuery, setSearchQuery] = useState('');
  const [status, setStatus] = useState('Ready. Load a CSV to start.');
  const [summary, setSummary] = useState('');
  
  const simulationRef = useRef(null);
  const zoomRef = useRef(null);

  // Initialize SVG and D3 elements
  useEffect(() => {
    if (!svgRef.current) return;

    const svg = d3.select(svgRef.current);
    const g = d3.select(gRef.current);
    const width = svg.node().clientWidth;
    const height = svg.node().clientHeight;

    // Setup zoom & pan
    const zoom = d3.zoom()
      .scaleExtent([0.1, 8])
      .on("zoom", (event) => {
        g.attr("transform", event.transform);
      });
    zoomRef.current = zoom;
    svg.call(zoom);

    // Setup arrowhead marker - use fixed sizes
    svg.append("defs").append("marker")
      .attr("id", "arrow")
      .attr("viewBox", "0 -5 10 10")
      .attr("refX", 20)
      .attr("refY", 0)
      .attr("markerWidth", 6)
      .attr("markerHeight", 6)
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M0,-5L10,0L0,5")
      .attr("fill", "#999");

    // Setup force simulation - distance will be updated dynamically in render
    const simulation = d3.forceSimulation()
      .force("link", d3.forceLink().id(d => d.id).distance(80).strength(d => 0.7))
      .force("charge", d3.forceManyBody().strength(-80))
      .force("center", d3.forceCenter(width / 2, height / 2))
      .force("collide", d3.forceCollide().radius(d => d.type === 'trial' ? 10 : 14));
    
    simulationRef.current = simulation;

    return () => {
      if (simulationRef.current) {
        simulationRef.current.stop();
      }
    };
  }, []);

  // Parse CSV text
  const parseCSV = useCallback((text) => {
    try {
      const parsed = d3.csvParse(text, d => ({
        nct_id: (d.nct_id || "").trim(),
        intervention_name: (d.intervention_name || d.interventionName || "").trim(),
        drug_name: (d.drug_name || d.DrugName || d.drugName || "").trim(),
        applno: (d.applno || d.ApplNo || "").trim(),
        match_confidence: +((d.match_confidence || d.matchConfidence || d.confidence || 0))
      })).filter(r => r.nct_id && r.drug_name);

      setRawEdges(parsed);
      setStatus(`Loaded ${parsed.length} rows from CSV`);
    } catch (err) {
      console.error(err);
      setStatus("Failed to parse CSV: " + err);
    }
  }, []);

  // Load sample data
  const loadSample = useCallback(() => {
    const sample = `nct_id,intervention_name,drug_name,applno,match_confidence
NCT00000102,Nifedipine,NIFEDIPINE,072409,1.0
NCT00000102,Placebo,PLACEBO,000000,1.0
NCT00000200,Metformin, METFORMIN,021345,0.95
NCT00000300,Pembrolizumab,Pembrolizumab,125514,0.9
NCT00000400,Nifedipine,NIFEDIPINE,072409,0.8
NCT00000500,Metformin,METFORMIN,021345,0.6`;
    parseCSV(sample);
  }, [parseCSV]);

  // Handle file input
  const handleFile = useCallback((evt) => {
    const f = evt.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target.result;
      parseCSV(text);
    };
    reader.readAsText(f);
  }, [parseCSV]);

  // Apply filters and update graph
  const applyFilters = useCallback(() => {
    if (!rawEdges || rawEdges.length === 0) {
      setStatus("No data loaded.");
      return;
    }

    // 1) filter by confidence
    let filtered = rawEdges.filter(r => r.match_confidence >= minConf);

    // 2) aggregate duplicates
    const pairMap = new Map();
    filtered.forEach(r => {
      const key = r.nct_id + "|" + r.drug_name;
      if (!pairMap.has(key)) {
        pairMap.set(key, {
          nct_id: r.nct_id,
          intervention_name: r.intervention_name,
          drug_name: r.drug_name,
          applnos: new Set(),
          confidences: []
        });
      }
      const v = pairMap.get(key);
      if (r.applno) v.applnos.add(r.applno);
      v.confidences.push(+r.match_confidence);
    });

    // build link objects with aggregated metrics
    let aggLinks = Array.from(pairMap.values()).map(v => {
      const confidences = v.confidences;
      const aggConf = edgeAgg === "max_conf" 
        ? Math.max(...confidences) 
        : confidences.reduce((a, b) => a + b, 0) / confidences.length;
      return {
        source: v.nct_id,
        target: v.drug_name + (v.applnos.size > 0 ? " | " + Array.from(v.applnos).join(",") : ""),
        nct_id: v.nct_id,
        intervention_name: v.intervention_name,
        drug_name: v.drug_name,
        applno: Array.from(v.applnos).join(","),
        match_confidence: aggConf,
        edge_count: v.confidences.length
      };
    });

    // 3) sort by confidence and/or edge_count and trim to maxEdges if needed
    aggLinks.sort((a, b) => {
      if (b.match_confidence !== a.match_confidence) return b.match_confidence - a.match_confidence;
      return b.edge_count - a.edge_count;
    });

    if (maxEdges > 0 && aggLinks.length > maxEdges) {
      aggLinks = aggLinks.slice(0, maxEdges);
    }

    // 4) build nodes from links (unique)
    const nodeMap = new Map();
    aggLinks.forEach(l => {
      if (!nodeMap.has(l.nct_id)) {
        nodeMap.set(l.nct_id, {
          id: l.nct_id,
          type: 'trial',
          label: l.nct_id
        });
      }
      const drugNodeId = l.drug_name + (l.applno ? " | " + l.applno : "");
      if (!nodeMap.has(drugNodeId)) {
        nodeMap.set(drugNodeId, {
          id: drugNodeId,
          type: 'drug',
          label: l.drug_name,
          applno: l.applno
        });
      }
    });

    // convert
    const newNodes = Array.from(nodeMap.values());
    const newLinks = aggLinks.map(l => ({
      source: l.nct_id,
      target: l.drug_name + (l.applno ? " | " + l.applno : ""),
      value: l.match_confidence,
      meta: l
    }));

    setNodes(newNodes);
    setLinks(newLinks);
    setSummary(`Nodes: ${newNodes.length} | Edges: ${newLinks.length} | Original rows: ${rawEdges.length}`);
    setStatus(`Rendering ${newLinks.length} edges, ${newNodes.length} nodes (minConf=${minConf})`);
  }, [rawEdges, minConf, maxEdges, edgeAgg]);

  // Render graph when nodes/links change
  useEffect(() => {
    if (nodes.length === 0 || !gRef.current || !simulationRef.current) return;

    const g = d3.select(gRef.current);
    const tooltip = d3.select(tooltipRef.current);
    const simulation = simulationRef.current;

    // Create node map for link mapping
    const nodeMap = new Map(nodes.map(n => [n.id, n]));

    // Map links to node objects
    const mappedLinks = links.map(l => ({
      source: nodeMap.get(l.source),
      target: nodeMap.get(l.target),
      value: l.value,
      meta: l.meta
    })).filter(l => l.source && l.target);

    // Clear previous
    g.selectAll("*").remove();

    // Draw links
    const link = g.append("g")
      .attr("stroke", "#999")
      .attr("stroke-opacity", 0.6)
      .selectAll("line")
      .data(mappedLinks)
      .join("line")
      .attr("stroke-width", d => Math.max(1, d.value * 3));

    // Node groups
    const node = g.append("g")
      .selectAll(".node")
      .data(nodes)
      .join("g")
      .attr("class", "node")
      .call(drag(simulation));

    // Add circles - use fixed pixel sizes
    node.append("circle")
      .attr("r", d => d.type === 'trial' ? 6 : 9)
      .attr("fill", d => d.type === 'trial' ? "#1f78b4" : "#ff7f0e")
      .attr("stroke", "#fff")
      .attr("stroke-width", 1.2)
      .on("mouseover", (event, d) => {
        tooltip.style("display", "block").html(tooltipHtml(d));
      })
      .on("mousemove", (event) => {
        const offsetVw = window.innerWidth * 0.012; // 12px converted to vw
        tooltip.style("left", (event.pageX + offsetVw) + "px")
          .style("top", (event.pageY + offsetVw) + "px");
      })
      .on("mouseout", () => {
        tooltip.style("display", "none");
      })
      .on("dblclick", (event, d) => {
        d.fx = d.fx == null ? d.x : null;
        d.fy = d.fy == null ? d.y : null;
        simulation.alpha(1).restart();
      });

    // Add labels - position dynamically based on node size to avoid overlap
    node.append("text")
      .text(d => d.type === 'trial' 
        ? d.label 
        : (d.label.length > 18 ? d.label.slice(0, 18) + "..." : d.label))
      .attr("x", d => d.type === 'trial' ? 12 : 15) // Offset based on node radius + padding (trial: 6+6, drug: 9+6)
      .attr("y", 0) // Start from center
      .attr("dy", "0.35em") // Center text vertically relative to node center
      .style("font-size", "1.0vw")
      .style("pointer-events", "none");

    // Update simulation with dynamic link distances
    // Use longer distances for drug-to-trial connections to spread blue nodes wider
    simulation.nodes(nodes);
    const linkForce = simulation.force("link");
    linkForce.links(mappedLinks);
    linkForce.distance(d => {
      // Check if this is a link from drug (orange) to trial (blue)
      // Increase distance to spread blue nodes wider around orange nodes
      if (d.source && d.target) {
        const sourceType = d.source.type;
        const targetType = d.target.type;
        
        // If link connects drug to trial, use longer distance
        if ((sourceType === 'drug' && targetType === 'trial') || 
            (sourceType === 'trial' && targetType === 'drug')) {
          return 150; // Longer distance for drug-trial connections
        }
      }
      return 80; // Default distance for other connections
    });
    simulation.alpha(1).restart();

    // Update positions on tick
    simulation.on("tick", () => {
      link
        .attr("x1", d => d.source.x)
        .attr("y1", d => d.source.y)
        .attr("x2", d => d.target.x)
        .attr("y2", d => d.target.y);

      node.attr("transform", d => `translate(${d.x},${d.y})`);
    });

    // Cleanup
    return () => {
      simulation.on("tick", null);
    };
  }, [nodes, links]);

  // Search highlighting
  useEffect(() => {
    if (!gRef.current) return;
    const g = d3.select(gRef.current);
    const q = searchQuery.trim().toLowerCase();

    if (!q) {
      g.selectAll(".node circle")
        .attr("stroke", "#fff")
        .attr("stroke-width", 0.8)
        .attr("opacity", 1);
      return;
    }

    g.selectAll(".node").select("circle")
      .attr("opacity", d => {
        const s = (d.id || "").toLowerCase();
        const label = (d.label || "").toLowerCase();
        return (s.includes(q) || label.includes(q)) ? 1 : 0.12;
      })
      .attr("stroke", d => {
        const s = (d.id || "").toLowerCase();
        const label = (d.label || "").toLowerCase();
        return (s.includes(q) || label.includes(q)) ? "#000" : "#fff";
      })
      .attr("stroke-width", d => {
        const s = (d.id || "").toLowerCase();
        const label = (d.label || "").toLowerCase();
        return (s.includes(q) || label.includes(q)) ? 2.5 : 1.2;
      });
  }, [searchQuery, nodes]);

  // Apply filters when rawEdges or filter parameters change
  useEffect(() => {
    if (rawEdges.length > 0) {
      applyFilters();
    }
  }, [rawEdges, minConf, maxEdges, edgeAgg, applyFilters]);

  // Tooltip HTML helper
  const tooltipHtml = (d) => {
    if (d.type === 'trial') {
      return `<div><strong>Trial</strong><br/>NCT: ${d.id}</div>`;
    } else {
      return `<div><strong>Drug</strong><br/>${d.label}<br/>ApplNo: ${d.applno || 'N/A'}</div>`;
    }
  };

  // Drag function
  const drag = (sim) => {
    function dragstarted(event, d) {
      if (!event.active) sim.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    }
    function dragged(event, d) {
      d.fx = event.x;
      d.fy = event.y;
    }
    function dragended(event, d) {
      if (!event.active) sim.alphaTarget(0);
    }
    return d3.drag()
      .on("start", dragstarted)
      .on("drag", dragged)
      .on("end", dragended);
  };

  // Reset view
  const resetView = () => {
    if (!svgRef.current || !zoomRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.transition().duration(600).call(zoomRef.current.transform, d3.zoomIdentity);
  };

  // Export SVG
  const exportSVG = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "aact_fda_network.svg";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="container">
      <div id="vis">
        <svg id="svg" ref={svgRef} width="100%" height="100%">
          <g ref={gRef}></g>
        </svg>
        <div className="tooltip" ref={tooltipRef} style={{ display: 'none' }}></div>
      </div>
      <div id="controls">
        <h2>AACT ↔ FDA Network Viewer</h2>

        <label>Load CSV (nct_id,intervention_name,drug_name,applno,match_confidence)</label>
        <input 
          type="file" 
          id="fileInput" 
          ref={fileInputRef}
          accept=".csv" 
          style={{ display: 'none' }}
          onChange={handleFile}
        />
        <button className="btn" onClick={() => fileInputRef.current?.click()}>
          Load CSV
        </button>
        <button className="btn secondary" onClick={loadSample}>
          Load sample (demo)
        </button>

        <div className="meta">Controls</div>

        <label>
          Min match confidence: <span>{minConf.toFixed(2)}</span>
        </label>
        <input
          type="range"
          id="confRange"
          min="0"
          max="1"
          step="0.01"
          value={minConf}
          onChange={(e) => setMinConf(parseFloat(e.target.value))}
        />

        <label>Max edges to render (top by confidence; 0 = all):</label>
        <input
          type="number"
          id="maxEdges"
          value={maxEdges}
          min="0"
          step="100"
          onChange={(e) => setMaxEdges(parseInt(e.target.value, 10) || 0)}
        />

        <label>Collapse duplicate edges by (aggregation):</label>
        <select
          id="edgeAgg"
          value={edgeAgg}
          onChange={(e) => setEdgeAgg(e.target.value)}
        >
          <option value="count">Count (default)</option>
          <option value="max_conf">Max confidence</option>
        </select>

        <label>Search (nct_id or drug name)</label>
        <input
          type="text"
          id="searchBox"
          placeholder="e.g. NCT00000102 or nifedipine"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />

        <div style={{ marginTop: '0.8vw' }}>
          <button className="btn" onClick={applyFilters}>
            Apply Filters
          </button>
          <button className="btn" onClick={resetView}>
            Reset View
          </button>
          <button className="btn" onClick={exportSVG}>
            Export SVG
          </button>
        </div>

        <div className="legend">
          <div className="small"><strong>Node types</strong></div>
          <div className="small">● Trial (blue) — nct_id</div>
          <div className="small">● Drug (orange) — FDA drug_name / applno</div>
        </div>

        <div className="info" id="summary">
          {summary && <div className="small">{summary}</div>}
        </div>

        <div className="insights" id="insights">
          <div className="small" style={{ marginTop: '1.2vw', marginBottom: '0.6vw' }}>
            <strong>Visualization Insights</strong>
          </div>
          {nodes.length > 0 && links.length > 0 && (
            <div className="insights-content">
              <div className="small insight-item">
                <strong>Network Structure:</strong> 
                <br />• {nodes.filter(n => n.type === 'trial').length} trial nodes, {nodes.filter(n => n.type === 'drug').length} drug nodes
                <br />• Average connections per node: {(links.length / nodes.length).toFixed(1)}
              </div>
              {rawEdges.length > 0 && (
                <div className="small insight-item">
                  <strong>Confidence Distribution:</strong>
                  <br />• High confidence (&gt;0.8): {rawEdges.filter(e => e.match_confidence > 0.8).length} links
                  <br />• Medium (0.5-0.8): {rawEdges.filter(e => e.match_confidence >= 0.5 && e.match_confidence <= 0.8).length} links
                  <br />• Low (&lt;0.5): {rawEdges.filter(e => e.match_confidence < 0.5).length} links
                </div>
              )}
              <div className="small insight-item">
                <strong>Observations:</strong>
                <br />• Blue (trial) nodes cluster around orange (drug) nodes
                <br />• Dense clusters indicate popular drugs with many trials
                <br />• Isolated nodes may represent unique drug-trial combinations
              </div>
            </div>
          )}
          {nodes.length === 0 && (
            <div className="small" style={{ fontStyle: 'italic', color: '#999' }}>
              Load data to see insights
            </div>
          )}
        </div>

        <div className="small" style={{ marginTop: '1.2vw' }}>
          Tips: For large datasets (&gt;5000 edges) increase min confidence or lower max edges. Consider pre-aggregating by drug name.
        </div>

        <div id="status">{status}</div>
      </div>
    </div>
  );
}

export default App;
