import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import cytoscape, { type Core, type ElementDefinition } from 'cytoscape';
import {
  Network,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  RotateCcw,
  Link2,
  Hash,
  ArrowUpRight,
  Compass,
  Sparkles,
} from 'lucide-react';
import type { PostRecord } from '../types/folio';
import { formatDateShort } from '../lib/utils';

export interface GraphConnectionSummary {
  targetPost: PostRecord;
  viaWikiLink: boolean;
  direction?: 'outgoing' | 'incoming' | 'bidirectional';
  sharedTags: string[];
}

/**
 * Extracts all [[WikiLink]] target titles referenced inside a post's blocks, rawMarkdown, and resources
 */
export function extractWikiLinkTargets(post: PostRecord): string[] {
  const targets = new Set<string>();
  const textChunks: string[] = [
    post.rawMarkdown || '',
    String(post.fields?.resources || ''),
    String(post.fields?.abstract || ''),
  ];

  for (const blk of post.contentBlocks || []) {
    if (blk.content) textChunks.push(blk.content);
    if (blk.calloutTitle) textChunks.push(blk.calloutTitle);
    if (blk.listItems) {
      for (const li of blk.listItems) textChunks.push(li.text);
    }
    if (blk.tableRows) {
      for (const row of blk.tableRows) {
        for (const cell of row) textChunks.push(cell);
      }
    }
  }

  const combined = textChunks.join('\n');
  // Match [[Target|Optional Alias]] but ignore media embeds ![[...]]
  const wikiRegex = /(?:^|[^!])\[\[([^\]|#\^]+)(?:[#\^][^\]|]*)?(?:\|[^\]]+)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = wikiRegex.exec(combined)) !== null) {
    const rawTarget = match[1].trim();
    if (
      rawTarget &&
      !/\.(png|jpe?g|webp|gif|svg|avif|bmp|mp4|webm|mov|m4v|ogv|mkv|avi|mp3|wav|ogg|m4a|pdf)$/i.test(
        rawTarget
      )
    ) {
      targets.add(rawTarget);
    }
  }

  return Array.from(targets);
}

/**
 * Resolves a WikiLink title string to a PostRecord in `allPosts`
 */
export function matchPostByWikiTarget(
  targetTitle: string,
  allPosts: PostRecord[]
): PostRecord | undefined {
  const clean = targetTitle.trim().toLowerCase();
  if (!clean) return undefined;
  return allPosts.find(
    (p) =>
      p.title.toLowerCase() === clean ||
      p.slug.toLowerCase() === clean ||
      (clean.length > 3 && p.title.toLowerCase().includes(clean))
  );
}

interface KnowledgeGraphProps {
  posts: PostRecord[];
  centerPostId?: string;
  onNavigatePost: (postId: string) => void;
  title?: string;
  subtitle?: string;
  heightClass?: string;
  defaultDepth?: 1 | 2;
  showControls?: boolean;
}

export const KnowledgeGraphView: React.FC<KnowledgeGraphProps> = ({
  posts,
  centerPostId,
  onNavigatePost,
  title,
  subtitle,
  heightClass = 'h-[420px]',
  defaultDepth = 1,
  showControls = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const activeLayoutRef = useRef<cytoscape.Layouts | null>(null);
  const postsRef = useRef<PostRecord[]>(posts);
  const onNavigatePostRef = useRef(onNavigatePost);
  const centerPostIdRef = useRef(centerPostId);

  useEffect(() => {
    postsRef.current = posts;
  }, [posts]);

  useEffect(() => {
    onNavigatePostRef.current = onNavigatePost;
  }, [onNavigatePost]);

  useEffect(() => {
    centerPostIdRef.current = centerPostId;
  }, [centerPostId]);

  const [edgeFilter, setEdgeFilter] = useState<'all' | 'wikilinks' | 'tags'>('all');
  const [showTagNodes, setShowTagNodes] = useState<boolean>(true);
  const [hopDepth, setHopDepth] = useState<1 | 2>(defaultDepth);
  const [layoutName, setLayoutName] = useState<'cose' | 'concentric' | 'circle'>('cose');
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [hoveredPost, setHoveredPost] = useState<PostRecord | null>(null);
  const [hoveredTag, setHoveredTag] = useState<{ name: string; count: number } | null>(
    null
  );
  const [selectedPostId, setSelectedPostId] = useState<string | null>(
    centerPostId || null
  );

  useEffect(() => {
    if (centerPostId) {
      setSelectedPostId(centerPostId);
    }
  }, [centerPostId]);

  // Build full graph adjacency & connection summaries
  const { elements, elementsSignature, neighborSummaries, stats } = useMemo(() => {
    const wikiEdges: { source: string; target: string }[] = [];
    const postMap = new Map<string, PostRecord>();
    for (const p of posts) {
      postMap.set(p.id, p);
    }

    // 1. Collect all resolved [[WikiLink]] edges between posts
    for (const sourcePost of posts) {
      const targets = extractWikiLinkTargets(sourcePost);
      for (const t of targets) {
        const matched = matchPostByWikiTarget(t, posts);
        if (matched && matched.id !== sourcePost.id) {
          wikiEdges.push({ source: sourcePost.id, target: matched.id });
        }
      }
    }

    // 2. Determine which posts are in scope (if centerPostId is set, filter by 1-hop or 2-hop neighborhood)
    const activePostIds = new Set<string>();
    if (!centerPostId) {
      posts.forEach((p) => activePostIds.add(p.id));
    } else {
      activePostIds.add(centerPostId);
      const centerPost = postMap.get(centerPostId);

      const areConnected = (a: PostRecord, b: PostRecord): boolean => {
        const hasWiki = wikiEdges.some(
          (e) =>
            (e.source === a.id && e.target === b.id) ||
            (e.source === b.id && e.target === a.id)
        );
        const hasSharedTag = a.tags.some((t) => b.tags.includes(t));
        if (edgeFilter === 'wikilinks') return hasWiki;
        if (edgeFilter === 'tags') return hasSharedTag;
        return hasWiki || hasSharedTag;
      };

      if (centerPost) {
        const hop1: PostRecord[] = [];
        for (const candidate of posts) {
          if (candidate.id === centerPost.id) continue;
          if (areConnected(centerPost, candidate)) {
            activePostIds.add(candidate.id);
            hop1.push(candidate);
          }
        }

        if (hopDepth === 2) {
          for (const h1 of hop1) {
            for (const candidate of posts) {
              if (activePostIds.has(candidate.id)) continue;
              if (areConnected(h1, candidate)) {
                activePostIds.add(candidate.id);
              }
            }
          }
        }
      }
    }

    const scopedPosts = posts.filter((p) => activePostIds.has(p.id));
    const cyElements: ElementDefinition[] = [];

    // 3. Add Post Nodes
    for (const p of scopedPosts) {
      const isCenter = p.id === centerPostId;
      const postType = String(p.fields?.type || p.tags[0] || 'Monograph');
      cyElements.push({
        data: {
          id: p.id,
          label: p.title.length > 34 ? `${p.title.slice(0, 32)}…` : p.title,
          fullTitle: p.title,
          nodeCategory: isCenter ? 'center-post' : 'post',
          postType,
          status: p.status,
        },
      });
    }

    // 4. Add WikiLink Edges
    let wikiEdgeCount = 0;
    if (edgeFilter === 'all' || edgeFilter === 'wikilinks') {
      const seenWikiPairs = new Set<string>();
      for (const e of wikiEdges) {
        if (activePostIds.has(e.source) && activePostIds.has(e.target)) {
          const edgeId = `wiki-${e.source}-${e.target}`;
          if (!seenWikiPairs.has(edgeId)) {
            seenWikiPairs.add(edgeId);
            wikiEdgeCount++;
            cyElements.push({
              data: {
                id: edgeId,
                source: e.source,
                target: e.target,
                edgeCategory: 'wikilink',
                label: '[[WikiLink]]',
              },
            });
          }
        }
      }
    }

    // 5. Add Tag Nodes & Tag Edges (or direct shared-tag edges between posts)
    let tagEdgeCount = 0;
    let tagNodeCount = 0;
    if (edgeFilter === 'all' || edgeFilter === 'tags') {
      if (showTagNodes) {
        const tagToPostIds = new Map<string, string[]>();
        for (const p of scopedPosts) {
          for (const t of p.tags) {
            const list = tagToPostIds.get(t) || [];
            list.push(p.id);
            tagToPostIds.set(t, list);
          }
        }

        for (const [tagName, memberPostIds] of tagToPostIds.entries()) {
          const isCenterTag =
            centerPostId && postMap.get(centerPostId)?.tags.includes(tagName);
          if (!centerPostId || isCenterTag || memberPostIds.length >= 2) {
            const tagNodeId = `tag-node-${tagName}`;
            tagNodeCount++;
            cyElements.push({
              data: {
                id: tagNodeId,
                label: `#${tagName}`,
                tagName,
                memberCount: memberPostIds.length,
                nodeCategory: 'tag',
              },
            });

            for (const pid of memberPostIds) {
              tagEdgeCount++;
              cyElements.push({
                data: {
                  id: `tag-edge-${tagNodeId}-${pid}`,
                  source: pid,
                  target: tagNodeId,
                  edgeCategory: 'tag',
                  label: `#${tagName}`,
                },
              });
            }
          }
        }
      } else {
        for (let i = 0; i < scopedPosts.length; i++) {
          for (let j = i + 1; j < scopedPosts.length; j++) {
            const a = scopedPosts[i];
            const b = scopedPosts[j];
            const shared = a.tags.filter((t) => b.tags.includes(t));
            if (shared.length > 0) {
              tagEdgeCount++;
              cyElements.push({
                data: {
                  id: `shared-tag-${a.id}-${b.id}`,
                  source: a.id,
                  target: b.id,
                  edgeCategory: 'tag',
                  label: shared.map((t) => `#${t}`).join(', '),
                },
              });
            }
          }
        }
      }
    }

    // 6. Compute neighbor connection summaries for the focused post (centerPostId or selectedPostId)
    const focusId = centerPostId || selectedPostId;
    const summaries: GraphConnectionSummary[] = [];
    if (focusId) {
      const focusPost = postMap.get(focusId);
      if (focusPost) {
        for (const other of scopedPosts) {
          if (other.id === focusPost.id) continue;
          const outWiki = wikiEdges.some(
            (e) => e.source === focusPost.id && e.target === other.id
          );
          const inWiki = wikiEdges.some(
            (e) => e.source === other.id && e.target === focusPost.id
          );
          const sharedTags = focusPost.tags.filter((t) => other.tags.includes(t));
          if (outWiki || inWiki || sharedTags.length > 0) {
            summaries.push({
              targetPost: other,
              viaWikiLink: outWiki || inWiki,
              direction:
                outWiki && inWiki
                  ? 'bidirectional'
                  : outWiki
                  ? 'outgoing'
                  : inWiki
                  ? 'incoming'
                  : undefined,
              sharedTags,
            });
          }
        }
      }
    }

    const sig = cyElements
      .map((el) => `${el.data.id}:${el.data.label || ''}:${el.data.nodeCategory || el.data.edgeCategory || ''}`)
      .join('|');

    return {
      elements: cyElements,
      elementsSignature: sig,
      neighborSummaries: summaries,
      stats: {
        postCount: scopedPosts.length,
        wikiEdgeCount,
        tagNodeCount,
        tagEdgeCount,
      },
    };
  }, [posts, centerPostId, selectedPostId, edgeFilter, showTagNodes, hopDepth]);

  const runCytoscapeLayout = useCallback(
    (cy: Core) => {
      if (!cy || cy.destroyed() || cy.elements().length === 0) return;

      if (activeLayoutRef.current) {
        try {
          activeLayoutRef.current.stop();
        } catch {
          // ignore if already stopped
        }
        activeLayoutRef.current = null;
      }

      const isDark = document.documentElement.classList.contains('dark');
      cy.style()
        .selector('node')
        .style({
          color: isDark ? '#F5F2EB' : '#1C1917',
          'text-outline-color': isDark ? '#141210' : '#FBF9F5',
          'text-outline-width': 2.5,
        })
        .update();

      const layoutConfig =
        layoutName === 'concentric'
          ? {
              name: 'concentric',
              animate: false,
              padding: 40,
              minNodeSpacing: 44,
              concentric: (node: any) =>
                node.data('nodeCategory') === 'center-post'
                  ? 10
                  : node.data('nodeCategory') === 'post'
                  ? 5
                  : 2,
              levelWidth: () => 2,
            }
          : layoutName === 'circle'
          ? {
              name: 'circle',
              animate: false,
              padding: 40,
            }
          : {
              name: 'cose',
              animate: false,
              padding: 42,
              nodeRepulsion: () => 9500,
              idealEdgeLength: () => 95,
              edgeElasticity: () => 100,
              gravity: 0.35,
            };

      const layout = cy.layout(layoutConfig as any);
      activeLayoutRef.current = layout;
      layout.run();
      cy.fit(cy.elements(), 40);
    },
    [layoutName]
  );

  // Initialize and update Cytoscape.js instance ONLY when graph topology or layout changes
  useEffect(() => {
    if (!containerRef.current) return;

    const isDark = document.documentElement.classList.contains('dark');

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      minZoom: 0.35,
      maxZoom: 2.6,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node',
          style: {
            label: 'data(label)',
            'font-family': 'Plus Jakarta Sans, -apple-system, sans-serif',
            'font-size': 11,
            'font-weight': 500,
            color: isDark ? '#F5F2EB' : '#1C1917',
            'text-valign': 'bottom',
            'text-halign': 'center',
            'text-margin-y': 7,
            'text-wrap': 'wrap',
            'text-max-width': '130px',
            'text-outline-color': isDark ? '#141210' : '#FBF9F5',
            'text-outline-width': 2.5,
            'background-color': '#57534E',
            'border-width': 2,
            'border-color': isDark ? '#2E2A27' : '#FBF9F5',
            width: 24,
            height: 24,
          },
        },
        {
          selector: 'node[nodeCategory = "center-post"]',
          style: {
            'background-color': '#9A3412',
            'border-width': 4,
            'border-color': '#FB923C',
            width: 34,
            height: 34,
            'font-size': 12,
            'font-weight': 700,
          },
        },
        {
          selector: 'node[nodeCategory = "post"]',
          style: {
            'background-color': '#9A3412',
            'border-width': 2.5,
            'border-color': isDark ? '#F5F2EB' : '#FBF9F5',
            width: 24,
            height: 24,
          },
        },
        {
          selector: 'node[nodeCategory = "tag"]',
          style: {
            shape: 'diamond',
            'background-color': '#14532D',
            'border-width': 1.5,
            'border-color': isDark ? '#4ADE80' : '#FBF9F5',
            width: 17,
            height: 17,
            'font-size': 10,
            color: isDark ? '#86EFAC' : '#14532D',
          },
        },
        {
          selector: 'edge[edgeCategory = "wikilink"]',
          style: {
            width: 2,
            'line-color': '#9A3412',
            'target-arrow-color': '#9A3412',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
            'arrow-scale': 0.85,
            opacity: 0.78,
          },
        },
        {
          selector: 'edge[edgeCategory = "tag"]',
          style: {
            width: 1.25,
            'line-style': 'dashed',
            'line-color': isDark ? '#78716C' : '#A8A29E',
            'curve-style': 'bezier',
            opacity: 0.65,
          },
        },
        {
          selector: '.faded',
          style: {
            opacity: 0.18,
          },
        },
        {
          selector: '.highlighted-node',
          style: {
            'border-width': 4,
            'border-color': '#FB923C',
            width: 30,
            height: 30,
          },
        },
        {
          selector: '.highlighted-edge',
          style: {
            width: 2.8,
            opacity: 1,
            'line-color': '#9A3412',
            'target-arrow-color': '#9A3412',
          },
        },
      ],
    });

    cyRef.current = cy;
    runCytoscapeLayout(cy);

    // Interactive Hover: Highlight connected ego-network & display preview card
    cy.on('mouseover', 'node', (evt) => {
      if (cy.destroyed()) return;
      const node = evt.target;
      const nodeId = node.id();
      const cat = node.data('nodeCategory');

      const neighborhood = node.closedNeighborhood();
      cy.elements().addClass('faded');
      neighborhood.removeClass('faded');
      node.addClass('highlighted-node');
      node.connectedEdges().addClass('highlighted-edge');

      if (cat === 'post' || cat === 'center-post') {
        const found = postsRef.current.find((p) => p.id === nodeId) || null;
        setHoveredPost(found);
        setHoveredTag(null);
      } else if (cat === 'tag') {
        setHoveredTag({
          name: node.data('tagName'),
          count: Number(node.data('memberCount') || 0),
        });
        setHoveredPost(null);
      }
    });

    cy.on('mouseout', 'node', () => {
      if (cy.destroyed()) return;
      cy.elements().removeClass('faded highlighted-node highlighted-edge');
      setHoveredPost(null);
      setHoveredTag(null);
    });

    // Interactive Click: Navigate to post or focus tag neighborhood
    cy.on('tap', 'node', (evt) => {
      if (cy.destroyed()) return;
      const node = evt.target;
      const nodeId = node.id();
      const cat = node.data('nodeCategory');

      if (cat === 'post' || cat === 'center-post') {
        setSelectedPostId(nodeId);
        if (nodeId !== centerPostIdRef.current) {
          onNavigatePostRef.current(nodeId);
        }
      } else if (cat === 'tag') {
        const neighborhood = node.closedNeighborhood();
        cy.elements().addClass('faded');
        neighborhood.removeClass('faded');
        cy.fit(neighborhood, 48);
      }
    });

    cy.on('tap', (evt) => {
      if (cy.destroyed()) return;
      if (evt.target === cy) {
        cy.elements().removeClass('faded highlighted-node highlighted-edge');
      }
    });

    return () => {
      if (activeLayoutRef.current) {
        try {
          activeLayoutRef.current.stop();
        } catch {
          // ignore
        }
        activeLayoutRef.current = null;
      }
      try {
        cy.stop();
        cy.destroy();
      } catch {
        // ignore
      }
      if (cyRef.current === cy) {
        cyRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elementsSignature, runCytoscapeLayout]);

  const handleZoom = (factor: number) => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    cy.zoom({
      level: cy.zoom() * factor,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  };

  const handleFit = () => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    cy.elements().removeClass('faded highlighted-node highlighted-edge');
    cy.fit(cy.elements(), 38);
  };

  return (
    <div
      className={`${
        isExpanded
          ? 'fixed inset-4 z-50 flex flex-col rounded-xl shadow-2xl'
          : 'relative rounded-lg'
      } border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] overflow-hidden font-sans-ui transition-all`}
    >
      {/* GRAPH HEADER & INTERACTIVE FILTER CONTROLS */}
      <div className="px-4 py-3 border-b border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6] dark:bg-[#1C1917] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Network className="w-4 h-4 text-[#9A3412] dark:text-[#FB923C] shrink-0" />
          <div>
            <h3 className="text-xs font-semibold text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-2">
              <span>
                {title ||
                  (centerPostId
                    ? 'Local Knowledge Graph (WikiLinks & Shared Tags)'
                    : 'Global Vault Knowledge Graph')}
              </span>
              <span className="font-mono-tabular text-[11px] font-normal text-[#78716C] dark:text-[#A8A29E]">
                ({stats.postCount} posts · {stats.wikiEdgeCount} [[links]] ·{' '}
                {stats.tagEdgeCount} tag links)
              </span>
            </h3>
            {subtitle && (
              <p className="text-[11px] text-[#78716C] dark:text-[#A8A29E]">{subtitle}</p>
            )}
          </div>
        </div>

        {showControls && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {/* Connection Type Filter */}
            <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#EBE6DF] dark:bg-[#262320] border border-[#E7E2D8] dark:border-[#2E2A27]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'wikilinks', label: '[[WikiLinks]]' },
                  { id: 'tags', label: '#Tags' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setEdgeFilter(tab.id)}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    edgeFilter === tab.id
                      ? 'bg-[#FBF9F5] dark:bg-[#141210] text-[#9A3412] dark:text-[#FB923C] shadow-2xs'
                      : 'text-[#78716C] hover:text-[#1C1917] dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* 1-Hop vs 2-Hop Depth Toggle (When in Local Post Graph mode) */}
            {centerPostId && (
              <button
                type="button"
                onClick={() => setHopDepth((d) => (d === 1 ? 2 : 1))}
                title="Toggle between 1-hop direct connections and 2-hop extended network"
                className="px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-[11px] font-mono-tabular text-[#57534E] dark:text-[#A8A29E] hover:border-[#9A3412]"
              >
                {hopDepth === 1 ? '1-Hop Local' : '2-Hop Extended'}
              </button>
            )}

            {/* Toggle #Tag Hub Nodes */}
            <button
              type="button"
              onClick={() => setShowTagNodes((v) => !v)}
              title="Toggle #Tag hub nodes on the graph canvas"
              className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 transition-colors ${
                showTagNodes
                  ? 'border-[#14532D]/40 bg-[#14532D]/10 text-[#14532D] dark:text-[#4ADE80]'
                  : 'border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-[#78716C]'
              }`}
            >
              <Hash className="w-3 h-3" />
              <span>Tag Nodes</span>
            </button>

            {/* Layout Selector */}
            <select
              value={layoutName}
              onChange={(e) =>
                setLayoutName(e.target.value as 'cose' | 'concentric' | 'circle')
              }
              aria-label="Graph Layout"
              className="px-2 py-1 rounded border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] text-[11px] text-[#57534E] dark:text-[#A8A29E]"
            >
              <option value="cose">Force (COSE)</option>
              <option value="concentric">Concentric</option>
              <option value="circle">Radial Circle</option>
            </select>

            {/* Zoom & Fit Controls */}
            <div className="flex items-center gap-0.5 border-l border-[#E7E2D8] dark:border-[#2E2A27] pl-1.5">
              <button
                type="button"
                onClick={() => handleZoom(1.25)}
                title="Zoom In"
                className="p-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-[#57534E] dark:text-[#A8A29E]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleZoom(0.8)}
                title="Zoom Out"
                className="p-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-[#57534E] dark:text-[#A8A29E]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleFit}
                title="Fit Graph to Viewport"
                className="p-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-[#57534E] dark:text-[#A8A29E]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsExpanded((v) => !v);
                  setTimeout(() => {
                    cyRef.current?.resize();
                    handleFit();
                  }, 60);
                }}
                title={isExpanded ? 'Exit Fullscreen' : 'Expand Graph Fullscreen'}
                className="p-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#262320] text-[#57534E] dark:text-[#A8A29E]"
              >
                {isExpanded ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* CYTOSCAPE INTERACTIVE GRAPH STAGE */}
      <div className={`relative w-full ${isExpanded ? 'flex-1 min-h-[65vh]' : heightClass}`}>
        <div
          ref={containerRef}
          className="w-full h-full cursor-grab active:cursor-grabbing bg-[radial-gradient(#E7E2D8_1px,transparent_1px)] dark:bg-[radial-gradient(#2E2A27_1px,transparent_1px)] [background-size:18px_18px]"
        />

        {/* LEGEND PILL (Bottom-Left) */}
        <div className="absolute left-3 bottom-3 pointer-events-none flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5]/90 dark:bg-[#1C1917]/90 backdrop-blur-xs text-[11px] text-[#57534E] dark:text-[#A8A29E]">
          {centerPostId && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-[#9A3412] ring-2 ring-[#FB923C]" />
              <span>Current Post</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#9A3412]" />
            <span>Post Node (Click to open)</span>
          </span>
          {showTagNodes && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rotate-45 bg-[#14532D]" />
              <span>#Tag Hub</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-[#9A3412]" />
            <span>[[WikiLink]]</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-b border-dashed border-[#78716C]" />
            <span>Shared Tag</span>
          </span>
        </div>

        {/* FLOATING HOVER NODE INSPECTOR CARD (Top-Right) */}
        {hoveredPost && (
          <div className="absolute right-3 top-3 z-20 w-72 sm:w-80 p-3.5 rounded-lg border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5]/95 dark:bg-[#1C1917]/95 backdrop-blur-md shadow-xl pointer-events-none space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#78716C]">
              <span className="px-2 py-0.5 rounded bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FB923C] font-semibold">
                {String(hoveredPost.fields?.type || hoveredPost.tags[0] || 'Monograph')}
              </span>
              <span className="font-mono-tabular">
                {formatDateShort(hoveredPost.publishedAt || hoveredPost.updatedAt)}
              </span>
            </div>
            <div className="text-sm font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] leading-snug">
              {hoveredPost.title}
            </div>
            {hoveredPost.fields?.subtitle && (
              <div className="text-xs font-serif-prose italic text-[#57534E] dark:text-[#A8A29E] line-clamp-1">
                {String(hoveredPost.fields.subtitle)}
              </div>
            )}
            <p className="text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2 leading-relaxed">
              {String(hoveredPost.fields?.abstract || hoveredPost.fields?.description || '')}
            </p>
            {hoveredPost.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {hoveredPost.tags.map((t) => (
                  <span
                    key={t}
                    className="px-1.5 py-0.5 rounded bg-[#EBE6DF] dark:bg-[#262320] text-[10px] font-mono-tabular text-[#57534E] dark:text-[#A8A29E]"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            )}
            {hoveredPost.id !== centerPostId && (
              <div className="pt-1 text-[11px] font-medium text-[#9A3412] dark:text-[#FB923C] flex items-center gap-1">
                <span>Click node to open monograph</span>
                <ArrowUpRight className="w-3 h-3" />
              </div>
            )}
          </div>
        )}

        {hoveredTag && (
          <div className="absolute right-3 top-3 z-20 px-3.5 py-2.5 rounded-lg border border-[#14532D]/30 bg-[#FBF9F5]/95 dark:bg-[#1C1917]/95 shadow-lg pointer-events-none">
            <div className="text-xs font-semibold text-[#14532D] dark:text-[#4ADE80] flex items-center gap-1">
              <Hash className="w-3.5 h-3.5" />
              <span>{hoveredTag.name}</span>
            </div>
            <div className="text-[11px] text-[#78716C] font-mono-tabular mt-0.5">
              Connects {hoveredTag.count} {hoveredTag.count === 1 ? 'post' : 'posts'} in this view
            </div>
          </div>
        )}
      </div>

      {/* CONNECTED POSTS RAIL BELOW GRAPH (Shows direct WikiLink & Tag neighbors for quick navigation) */}
      {neighborSummaries.length > 0 && (
        <div className="px-4 py-3 border-t border-[#E7E2D8] dark:border-[#2E2A27] bg-[#F4EFE6]/60 dark:bg-[#1C1917]/60">
          <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-[#78716C] mb-2">
            Connected Posts via [[WikiLinks]] &amp; Shared #Tags ({neighborSummaries.length})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {neighborSummaries.map((item) => (
              <button
                key={item.targetPost.id}
                type="button"
                onClick={() => onNavigatePost(item.targetPost.id)}
                className="group text-left p-2.5 rounded-md border border-[#E7E2D8] dark:border-[#2E2A27] bg-[#FBF9F5] dark:bg-[#141210] hover:border-[#9A3412] transition-colors flex flex-col justify-between gap-1.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-[#78716C]">
                    <span className="text-[#9A3412] dark:text-[#FB923C] font-sans-ui font-semibold">
                      {String(
                        item.targetPost.fields?.type ||
                          item.targetPost.tags[0] ||
                          'Monograph'
                      )}
                    </span>
                    <ArrowUpRight className="w-3 h-3 text-[#78716C] group-hover:text-[#9A3412] shrink-0" />
                  </div>
                  <div className="text-xs font-serif-display font-semibold text-[#1C1917] dark:text-[#F5F2EB] group-hover:text-[#9A3412] dark:group-hover:text-[#FB923C] line-clamp-1 mt-0.5">
                    {item.targetPost.title}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-[#E7E2D8]/60 dark:border-[#2E2A27]">
                  {item.viaWikiLink && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FB923C] text-[10px] font-mono-tabular">
                      <Link2 className="w-2.5 h-2.5" />
                      <span>
                        {item.direction === 'bidirectional'
                          ? '[[Bidirectional]]'
                          : item.direction === 'outgoing'
                          ? '[[Outgoing Link]]'
                          : '[[Backlink]]'}
                      </span>
                    </span>
                  )}
                  {item.sharedTags.map((t) => (
                    <span
                      key={t}
                      className="px-1.5 py-0.5 rounded bg-[#14532D]/10 text-[#14532D] dark:text-[#4ADE80] text-[10px] font-mono-tabular"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
