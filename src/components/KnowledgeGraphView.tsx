import React, { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { Core } from 'cytoscape';
import {
  Network,
  FileText,
  Hash,
  Layers,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Sparkles,
  ArrowUpLeft,
  X,
  Check,
  Maximize2,
  Minimize2,
  Bookmark,
} from 'lucide-react';
import type { PostRecord, VisitorProfile } from '../types/folio';
import { formatDateShort } from '../lib/utils';
import { t, toPersianDigits } from '../lib/i18n';
import { Portal } from './Portal';

export function extractWikiLinkTargets(raw: string): string[] {
  if (!raw) return [];
  return Array.from(raw.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g))
    .map((m) => m[1].trim())
    .filter(Boolean);
}

interface KnowledgeGraphViewProps {
  posts: PostRecord[];
  onNavigate?: (path: string) => void;
  onNavigatePost?: (postId: string) => void;
  onNavigateTag?: (tagName: string) => void;
  centerPostId?: string;
  centerTag?: string;
  title?: string;
  subtitle?: string;
  heightClass?: string;
  compact?: boolean;
  visitorProfile?: VisitorProfile | null;
}

type ColorByMode = 'type' | 'cluster' | 'activity';
type EdgeKind = 'post-tag' | 'post-post' | 'tag-tag';

interface GraphNodeMeta {
  id: string;
  nodeType: 'post' | 'tag';
  label: string;
  subtitle?: string;
  postId?: string;
  tagName?: string;
  degree: number;
  weight: number;
  clusterId: number;
  clusterColor: string;
  hasRead?: boolean;
  hasHighlight?: boolean;
  excerpt?: string;
  readingTime?: number;
  createdAt?: string;
  tags?: string[];
  passageCount?: number;
  postCount?: number;
}

interface GraphEdgeMeta {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  weight: number;
  sharedItems: string[];
  reasonLabel: string;
}

const CLUSTER_PALETTE_LIGHT = [
  '#1E40AF', // Persian Blue
  '#0284C7', // Sky Blue
  '#0369A1', // Deep Ocean Blue
  '#4F46E5', // Indigo Slate
  '#0F766E', // Cool Teal
  '#CA8A04', // Saffron Gold
];

const CLUSTER_PALETTE_DARK = [
  '#38BDF8', // Sky Blue
  '#60A5FA', // Soft Cobalt
  '#818CF8', // Soft Indigo
  '#2DD4BF', // Cool Aqua
  '#EAB308', // Saffron Gold
  '#94A3B8', // Cool Slate
];

function detectDarkMode(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('dark');
}

export const KnowledgeGraphView: React.FC<KnowledgeGraphViewProps> = ({
  posts,
  onNavigate,
  onNavigatePost,
  onNavigateTag,
  centerPostId,
  centerTag,
  title,
  heightClass,
  compact = false,
  visitorProfile,
}) => {
  const cyRef = useRef<HTMLDivElement | null>(null);
  const cyInstance = useRef<Core | null>(null);

  const [isDark, setIsDark] = useState<boolean>(detectDarkMode);

  // Controls
  const [depth, setDepth] = useState<1 | 2 | 3>(compact ? 1 : 3);
  const [showPosts, setShowPosts] = useState<boolean>(true);
  const [showTags, setShowTags] = useState<boolean>(true);
  const [showPostTagEdges, setShowPostTagEdges] = useState<boolean>(true);
  const [showPostPostEdges, setShowPostPostEdges] = useState<boolean>(true);
  const [showTagTagEdges, setShowTagTagEdges] = useState<boolean>(!compact);
  const [minDegree, setMinDegree] = useState<number>(0);
  const [colorBy, setColorBy] = useState<ColorByMode>('type');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [onlyMyActivity, setOnlyMyActivity] = useState<boolean>(false);
  const [isExpandedModal, setIsExpandedModal] = useState<boolean>(false);
  const [showControlsDrawer, setShowControlsDrawer] = useState<boolean>(!compact);

  // Interactive Selection / Hover state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    centerPostId ? `post:${centerPostId}` : centerTag ? `tag:${centerTag}` : null
  );
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  // Watch dark mode changes on documentElement
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(detectDarkMode());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  // Reader activity lookup sets
  const readPostIds = useMemo(() => {
    const set = new Set<string>();
    (visitorProfile?.readingHistory || []).forEach((r) => set.add(r.postId));
    return set;
  }, [visitorProfile]);

  const highlightedPostIds = useMemo(() => {
    const set = new Set<string>();
    (visitorProfile?.notes || []).forEach((n) => set.add(n.postId));
    (visitorProfile?.likedPostIds || []).forEach((id) => set.add(id));
    return set;
  }, [visitorProfile]);

  const navigateToPostId = (postId: string) => {
    if (onNavigatePost) {
      onNavigatePost(postId);
    } else if (onNavigate) {
      onNavigate(`/posts/${postId}`);
    }
  };

  const navigateToTagName = (tagName: string) => {
    if (onNavigateTag) {
      onNavigateTag(tagName);
    } else if (onNavigate) {
      onNavigate(`/tags/${encodeURIComponent(tagName)}`);
    }
  };

  // 1. Build Full Raw Graph Data from Posts & Tags
  const fullGraphData = useMemo(() => {
    const releasedPosts = posts.filter(
      (p) => p.status === 'RELEASED' || p.id === centerPostId
    );
    const nodesMap = new Map<string, GraphNodeMeta>();
    const edgesList: GraphEdgeMeta[] = [];

    const tagToPosts = new Map<string, Set<string>>();
    const postToTags = new Map<string, Set<string>>();
    const tagPassageCounts = new Map<string, number>();

    releasedPosts.forEach((post) => {
      const postTags = new Set<string>();
      (post.tags || []).forEach((tg) => {
        if (tg.trim()) postTags.add(tg.trim());
      });

      if (post.inlineTags && post.inlineTags.length > 0) {
        for (const inlineTag of post.inlineTags) {
          const normalized = inlineTag.trim();
          if (!normalized) continue;
          postTags.add(normalized);
          tagPassageCounts.set(
            normalized,
            (tagPassageCounts.get(normalized) || 0) +
              Math.max(1, Number(post.inlineTagCounts?.[normalized] || 1))
          );
        }
      } else {
        (post.contentBlocks || []).forEach((b) => {
          const inlineTags = Array.from(
            (b.content || '').matchAll(/(?:^|\s)#([a-zA-Z0-9_\u0600-\u06FF-]+)/g)
          ).map((m) => m[1]);
          inlineTags.forEach((tg) => {
            if (tg.trim()) {
              postTags.add(tg.trim());
              tagPassageCounts.set(tg.trim(), (tagPassageCounts.get(tg.trim()) || 0) + 1);
            }
          });
        });
      }

      postToTags.set(post.id, postTags);
      postTags.forEach((tg) => {
        if (!tagToPosts.has(tg)) tagToPosts.set(tg, new Set());
        tagToPosts.get(tg)!.add(post.id);
      });
    });

    // Assign deterministic cluster IDs based on primary tag
    const allTagsSorted = Array.from(tagToPosts.keys()).sort();
    const tagClusterMap = new Map<string, number>();
    allTagsSorted.forEach((tg, idx) => {
      tagClusterMap.set(tg, idx % 6);
    });

    const palette = isDark ? CLUSTER_PALETTE_DARK : CLUSTER_PALETTE_LIGHT;

    // Create Post Nodes
    releasedPosts.forEach((post) => {
      const pTags = Array.from(postToTags.get(post.id) || []);
      const primaryTag = pTags[0] || '';
      const clusterId = tagClusterMap.get(primaryTag) ?? 0;
      const nodeId = `post:${post.id}`;

      nodesMap.set(nodeId, {
        id: nodeId,
        nodeType: 'post',
        label: post.title,
        subtitle: post.authorName || t('graph.node.editorial_note'),
        postId: post.id,
        degree: 0,
        weight: Math.max(
          1,
          pTags.length +
            Math.round((post.blockCount ?? post.contentBlocks?.length ?? 1) / 3)
        ),
        clusterId,
        clusterColor: palette[clusterId % palette.length],
        hasRead: readPostIds.has(post.id),
        hasHighlight: highlightedPostIds.has(post.id),
        excerpt: String(post.fields.abstract || post.fields.description || ''),
        readingTime: Number(post.fields.readingTime || 5),
        createdAt: post.publishedAt || post.createdAt,
        tags: pTags,
      });
    });

    // Create Tag Nodes
    allTagsSorted.forEach((tg) => {
      const linkedPosts = tagToPosts.get(tg) || new Set();
      const clusterId = tagClusterMap.get(tg) ?? 0;
      const nodeId = `tag:${tg}`;
      const pCount = tagPassageCounts.get(tg) || linkedPosts.size * 2;

      nodesMap.set(nodeId, {
        id: nodeId,
        nodeType: 'tag',
        label: `#${tg}`,
        subtitle: t('graph.node.tag_subtitle', {
          posts: linkedPosts.size,
          passages: pCount,
        }),
        tagName: tg,
        degree: 0,
        weight: Math.max(2, linkedPosts.size * 2 + Math.min(6, Math.floor(pCount / 2))),
        clusterId,
        clusterColor: palette[clusterId % palette.length],
        postCount: linkedPosts.size,
        passageCount: pCount,
      });
    });

    // Edge Type 1: Post <-> Tag
    releasedPosts.forEach((post) => {
      const pTags = Array.from(postToTags.get(post.id) || []);
      pTags.forEach((tg) => {
        const source = `post:${post.id}`;
        const target = `tag:${tg}`;
        const blockHits =
          post.inlineTagCounts?.[tg] ??
          (post.contentBlocks || []).filter((b) =>
            (b.content || '').includes(`#${tg}`)
          ).length;
        const w = Math.max(1, blockHits);
        edgesList.push({
          id: `edge:pt:${post.id}:${tg}`,
          source,
          target,
          kind: 'post-tag',
          weight: w,
          sharedItems: [`#${tg}`],
          reasonLabel: t('graph.edge.post_tag_reason', { count: w, tag: tg }),
        });
      });
    });

    // Edge Type 2: Post <-> Post (shared tags)
    for (let i = 0; i < releasedPosts.length; i++) {
      for (let j = i + 1; j < releasedPosts.length; j++) {
        const pA = releasedPosts[i];
        const pB = releasedPosts[j];
        const tagsA = postToTags.get(pA.id) || new Set<string>();
        const tagsB = postToTags.get(pB.id) || new Set<string>();
        const shared = Array.from(tagsA).filter((tItem) => tagsB.has(tItem));

        if (shared.length > 0) {
          edgesList.push({
            id: `edge:pp:${pA.id}:${pB.id}`,
            source: `post:${pA.id}`,
            target: `post:${pB.id}`,
            kind: 'post-post',
            weight: shared.length,
            sharedItems: shared.map((s) => `#${s}`),
            reasonLabel: t('graph.edge.post_post_reason', {
              count: shared.length,
              tags: shared.slice(0, 3).join('، '),
            }),
          });
        }
      }
    }

    // Edge Type 3: Tag <-> Tag (co-occurrence in same post)
    for (let i = 0; i < allTagsSorted.length; i++) {
      for (let j = i + 1; j < allTagsSorted.length; j++) {
        const tA = allTagsSorted[i];
        const tB = allTagsSorted[j];
        const postsA = tagToPosts.get(tA) || new Set<string>();
        const postsB = tagToPosts.get(tB) || new Set<string>();
        const sharedPostIds = Array.from(postsA).filter((id) => postsB.has(id));

        if (sharedPostIds.length > 0) {
          edgesList.push({
            id: `edge:tt:${tA}:${tB}`,
            source: `tag:${tA}`,
            target: `tag:${tB}`,
            kind: 'tag-tag',
            weight: sharedPostIds.length,
            sharedItems: sharedPostIds,
            reasonLabel: t('graph.edge.tag_tag_reason', { count: sharedPostIds.length }),
          });
        }
      }
    }

    edgesList.forEach((edge) => {
      const s = nodesMap.get(edge.source);
      const tgNode = nodesMap.get(edge.target);
      if (s) s.degree += 1;
      if (tgNode) tgNode.degree += 1;
    });

    return {
      nodes: Array.from(nodesMap.values()),
      edges: edgesList,
      nodesMap,
    };
  }, [posts, centerPostId, isDark, readPostIds, highlightedPostIds]);

  // 2. Apply User Filters + Local Ego-Hop Depth Filter
  const filteredGraph = useMemo(() => {
    const centerNodeId = centerPostId
      ? `post:${centerPostId}`
      : centerTag
      ? `tag:${centerTag}`
      : null;

    const activeEdges = fullGraphData.edges.filter((e) => {
      if (e.kind === 'post-tag' && !showPostTagEdges) return false;
      if (e.kind === 'post-post' && !showPostPostEdges) return false;
      if (e.kind === 'tag-tag' && !showTagTagEdges) return false;
      return true;
    });

    const candidateNodeIds = new Set<string>();
    fullGraphData.nodes.forEach((n) => {
      if (n.nodeType === 'post' && !showPosts) return;
      if (n.nodeType === 'tag' && !showTags) return;
      if (n.degree < minDegree && n.id !== centerNodeId) return;

      if (onlyMyActivity && n.nodeType === 'post') {
        if (!n.hasRead && !n.hasHighlight && n.id !== centerNodeId) return;
      }

      candidateNodeIds.add(n.id);
    });

    const egoOriginId = centerNodeId || (depth < 3 ? selectedNodeId : null);
    let allowedByDepthIds = candidateNodeIds;

    if (egoOriginId && candidateNodeIds.has(egoOriginId) && depth < 3) {
      const visited = new Set<string>([egoOriginId]);
      let frontier = new Set<string>([egoOriginId]);

      for (let step = 0; step < depth; step++) {
        const nextFrontier = new Set<string>();
        activeEdges.forEach((edge) => {
          if (
            frontier.has(edge.source) &&
            candidateNodeIds.has(edge.target) &&
            !visited.has(edge.target)
          ) {
            visited.add(edge.target);
            nextFrontier.add(edge.target);
          } else if (
            frontier.has(edge.target) &&
            candidateNodeIds.has(edge.source) &&
            !visited.has(edge.source)
          ) {
            visited.add(edge.source);
            nextFrontier.add(edge.source);
          }
        });
        frontier = nextFrontier;
      }
      allowedByDepthIds = visited;
    }

    const finalNodes = fullGraphData.nodes.filter((n) => allowedByDepthIds.has(n.id));
    const finalNodeIdSet = new Set(finalNodes.map((n) => n.id));
    const finalEdges = activeEdges.filter(
      (e) => finalNodeIdSet.has(e.source) && finalNodeIdSet.has(e.target)
    );

    return {
      nodes: finalNodes,
      edges: finalEdges,
      centerNodeId,
    };
  }, [
    fullGraphData,
    centerPostId,
    centerTag,
    showPosts,
    showTags,
    showPostTagEdges,
    showPostPostEdges,
    showTagTagEdges,
    minDegree,
    onlyMyActivity,
    depth,
    selectedNodeId,
  ]);

  const selectedNodeMeta = useMemo(() => {
    if (!selectedNodeId) return null;
    return fullGraphData.nodesMap.get(selectedNodeId) || null;
  }, [selectedNodeId, fullGraphData]);

  const selectedNodeConnections = useMemo(() => {
    if (!selectedNodeId) return [];
    const conns: Array<{ node: GraphNodeMeta; edge: GraphEdgeMeta }> = [];
    filteredGraph.edges.forEach((e) => {
      if (e.source === selectedNodeId) {
        const targetNode = fullGraphData.nodesMap.get(e.target);
        if (targetNode) conns.push({ node: targetNode, edge: e });
      } else if (e.target === selectedNodeId) {
        const sourceNode = fullGraphData.nodesMap.get(e.source);
        if (sourceNode) conns.push({ node: sourceNode, edge: e });
      }
    });
    return conns.sort((a, b) => b.edge.weight - a.edge.weight);
  }, [selectedNodeId, filteredGraph.edges, fullGraphData.nodesMap]);

  const hoveredEdgeMeta = useMemo(() => {
    if (!hoveredEdgeId) return null;
    return filteredGraph.edges.find((e) => e.id === hoveredEdgeId) || null;
  }, [hoveredEdgeId, filteredGraph.edges]);

  // 3. Render & Synchronize Cytoscape Instance
  useEffect(() => {
    if (!cyRef.current) return;

    const elements: cytoscape.ElementDefinition[] = [];

    filteredGraph.nodes.forEach((node) => {
      const isCenter = node.id === filteredGraph.centerNodeId;
      const isSearchMatch =
        searchTerm.trim().length > 0 &&
        node.label.toLowerCase().includes(searchTerm.trim().toLowerCase());

      let bgColor =
        node.nodeType === 'post'
          ? isDark
            ? '#38BDF8'
            : '#1E40AF'
          : isDark
          ? '#60A5FA'
          : '#0284C7';

      if (colorBy === 'cluster') {
        bgColor = node.clusterColor;
      } else if (colorBy === 'activity') {
        if (node.hasHighlight) {
          bgColor = isDark ? '#EAB308' : '#CA8A04';
        } else if (node.hasRead) {
          bgColor = isDark ? '#38BDF8' : '#1E40AF';
        } else {
          bgColor = isDark ? '#475569' : '#94A3B8';
        }
      }

      const baseSize =
        node.nodeType === 'post'
          ? Math.min(48, 22 + node.degree * 3 + Math.min(10, node.weight))
          : Math.min(42, 18 + node.degree * 2.5);

      elements.push({
        data: {
          id: node.id,
          label:
            node.label.length > 26
              ? node.label.slice(0, 25) + '…'
              : node.label,
          nodeType: node.nodeType,
          bgColor,
          size: isCenter ? baseSize + 8 : baseSize,
          borderWidth: isCenter || isSearchMatch ? 4 : node.hasHighlight ? 3 : 1.5,
          borderColor: isSearchMatch
            ? '#EAB308'
            : isCenter
            ? isDark
              ? '#F1F5F9'
              : '#0F172A'
            : node.hasHighlight
            ? '#CA8A04'
            : isDark
            ? '#0B111E'
            : '#F8FAFC',
        },
        classes: [
          node.nodeType === 'tag' ? 'tag-node' : 'post-node',
          isCenter ? 'center-node' : '',
          isSearchMatch ? 'search-match' : '',
        ]
          .filter(Boolean)
          .join(' '),
      });
    });

    filteredGraph.edges.forEach((edge) => {
      let lineStyle: 'solid' | 'dashed' | 'dotted' = 'solid';
      let lineColor = isDark ? '#334155' : '#CBD5E1';

      if (edge.kind === 'post-post') {
        lineColor = isDark ? '#38BDF8' : '#1E40AF';
        lineStyle = 'solid';
      } else if (edge.kind === 'tag-tag') {
        lineColor = isDark ? '#60A5FA' : '#0284C7';
        lineStyle = 'dashed';
      } else {
        lineColor = isDark ? '#475569' : '#94A3B8';
        lineStyle = 'solid';
      }

      elements.push({
        data: {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          kind: edge.kind,
          weight: Math.min(5, Math.max(1.2, edge.weight * 1.1)),
          lineColor,
          lineStyle,
        },
      });
    });

    if (cyInstance.current) {
      cyInstance.current.destroy();
    }

    const cy = cytoscape({
      container: cyRef.current,
      elements,
      style: [
        {
          selector: 'node',
          style: {
            label: 'data(label)',
            'background-color': 'data(bgColor)',
            width: 'data(size)',
            height: 'data(size)',
            'font-family': 'Vazirmatn, sans-serif',
            'font-size': compact ? '10px' : '11px',
            'font-weight': 600,
            color: isDark ? '#F1F5F9' : '#0F172A',
            'text-valign': 'bottom',
            'text-halign': 'center',
            'text-margin-y': 6,
            'text-wrap': 'wrap',
            'text-max-width': '130px',
            'text-background-color': isDark ? '#0B111E' : '#F8FAFC',
            'text-background-opacity': 0.85,
            'text-background-padding': '3px',
            'text-background-shape': 'roundrectangle',
            'border-width': 'data(borderWidth)',
            'border-color': 'data(borderColor)',
            'transition-property':
              'background-color, width, height, border-width, opacity',
            'transition-duration': 180,
          },
        },
        {
          selector: 'node.tag-node',
          style: {
            shape: 'round-diamond',
            'font-family': 'JetBrains Mono, Vazirmatn, monospace',
          },
        },
        {
          selector: 'node.post-node',
          style: {
            shape: 'ellipse',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 'data(weight)',
            'line-color': 'data(lineColor)',
            'line-style': 'data(lineStyle)' as any,
            'curve-style': 'bezier',
            opacity: 0.68,
            'transition-property': 'line-color, width, opacity',
            'transition-duration': 180,
          },
        },
        {
          selector: '.dimmed',
          style: {
            opacity: 0.16,
          },
        },
        {
          selector: 'node.highlighted',
          style: {
            'border-width': 4,
            'border-color': isDark ? '#38BDF8' : '#1E40AF',
            opacity: 1,
            'z-index': 999,
          },
        },
        {
          selector: 'edge.highlighted',
          style: {
            opacity: 1,
            width: 3.2,
            'line-color': isDark ? '#38BDF8' : '#1E40AF',
            'z-index': 998,
          },
        },
      ],
      layout: {
        name: filteredGraph.centerNodeId && compact ? 'concentric' : 'cose',
        animate: true,
        animationDuration: 450,
        padding: compact ? 28 : 48,
        nodeRepulsion: () => 9500,
        idealEdgeLength: () => (compact ? 65 : 95),
        concentric: (node: any) =>
          node.id() === filteredGraph.centerNodeId ? 10 : node.degree(),
        levelWidth: () => 2,
      } as any,
      minZoom: 0.25,
      maxZoom: 3,
      wheelSensitivity: 0.25,
    });

    const applyFocusRing = (focusId: string | null) => {
      cy.elements().removeClass('dimmed highlighted');
      if (!focusId) return;
      const targetNode = cy.getElementById(focusId);
      if (targetNode && targetNode.length > 0) {
        const neighborhood = targetNode.closedNeighborhood();
        cy.elements().not(neighborhood).addClass('dimmed');
        neighborhood.addClass('highlighted');
      }
    };

    if (selectedNodeId) {
      applyFocusRing(selectedNodeId);
    }

    cy.on('tap', 'node', (evt) => {
      const tappedId: string = evt.target.id();
      setSelectedNodeId(tappedId);
      applyFocusRing(tappedId);
    });

    cy.on('dbltap', 'node', (evt) => {
      const tappedId: string = evt.target.id();
      if (tappedId.startsWith('post:')) {
        navigateToPostId(tappedId.replace('post:', ''));
      } else if (tappedId.startsWith('tag:')) {
        navigateToTagName(tappedId.replace('tag:', ''));
      }
    });

    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        setSelectedNodeId(null);
        applyFocusRing(null);
      }
    });

    cy.on('mouseover', 'node', (evt) => {
      if (cyRef.current) cyRef.current.style.cursor = 'pointer';
      if (!selectedNodeId) {
        applyFocusRing(evt.target.id());
      }
    });

    cy.on('mouseout', 'node', () => {
      if (cyRef.current) cyRef.current.style.cursor = 'default';
      if (!selectedNodeId) {
        applyFocusRing(null);
      }
    });

    cy.on('mouseover', 'edge', (evt) => {
      setHoveredEdgeId(evt.target.id());
    });
    cy.on('mouseout', 'edge', () => {
      setHoveredEdgeId(null);
    });

    cyInstance.current = cy;

    return () => {
      cy.destroy();
    };
  }, [filteredGraph, isDark, colorBy, searchTerm, compact]);

  useEffect(() => {
    const cy = cyInstance.current;
    if (!cy) return;
    cy.elements().removeClass('dimmed highlighted');
    if (!selectedNodeId) return;
    const targetNode = cy.getElementById(selectedNodeId);
    if (targetNode && targetNode.length > 0) {
      const neighborhood = targetNode.closedNeighborhood();
      cy.elements().not(neighborhood).addClass('dimmed');
      neighborhood.addClass('highlighted');
    }
  }, [selectedNodeId]);

  const handleZoom = (factor: number) => {
    const cy = cyInstance.current;
    if (!cy) return;
    cy.zoom({
      level: cy.zoom() * factor,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  };

  const handleResetView = () => {
    const cy = cyInstance.current;
    if (!cy) return;
    setSelectedNodeId(
      centerPostId ? `post:${centerPostId}` : centerTag ? `tag:${centerTag}` : null
    );
    cy.elements().removeClass('dimmed highlighted');
    cy.fit(undefined, compact ? 28 : 48);
  };

  const handleFocusNode = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    const cy = cyInstance.current;
    if (!cy) return;
    const ele = cy.getElementById(nodeId);
    if (ele && ele.length > 0) {
      cy.animate({
        center: { eles: ele },
        zoom: Math.max(cy.zoom(), 1.25),
        duration: 320,
      });
    }
  };

  const navigateToSelected = (node: GraphNodeMeta) => {
    if (node.nodeType === 'post' && node.postId) {
      navigateToPostId(node.postId);
    } else if (node.nodeType === 'tag' && node.tagName) {
      navigateToTagName(node.tagName);
    }
  };

  const renderGraphWorkspace = (inModal = false) => {
    const canvasHeightClass = inModal
      ? 'h-[78vh]'
      : heightClass
      ? heightClass
      : compact
      ? 'h-[360px]'
      : 'h-[560px]';

    return (
      <div
        className={`relative w-full rounded-sm border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] overflow-hidden shadow-xs transition-all ${
          inModal ? 'shadow-2xl' : ''
        }`}
      >
        {/* Top Graph Control Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/90 dark:bg-[#111A2E]/90 backdrop-blur-md">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1E40AF] dark:text-[#38BDF8]">
              <Network className="w-3.5 h-3.5" />
              {title ||
                (centerPostId || centerTag
                  ? t('graph.header.local_title')
                  : t('graph.header.global_title'))}
            </span>
            <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8] bg-[#F8FAFC] dark:bg-[#0B111E] px-2 py-0.5 rounded-sm border border-[#E2E8F0] dark:border-[#1E293B]">
              {t('graph.header.stats', {
                nodes: filteredGraph.nodes.length,
                edges: filteredGraph.edges.length,
              })}
            </span>
          </div>

          {/* Quick Depth & Mode Switchers */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Ego Depth Selector */}
            <div
              className="inline-flex items-center rounded-sm border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] p-0.5 text-[11px]"
              title={t('graph.depth.tooltip')}
            >
              <button
                type="button"
                onClick={() => setDepth(1)}
                className={`px-2 py-0.5 rounded-sm transition-colors ${
                  depth === 1
                    ? 'bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] font-bold'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
                }`}
              >
                {t('graph.depth.hop1')}
              </button>
              <button
                type="button"
                onClick={() => setDepth(2)}
                className={`px-2 py-0.5 rounded-sm transition-colors ${
                  depth === 2
                    ? 'bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] font-bold'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
                }`}
              >
                {t('graph.depth.hop2')}
              </button>
              <button
                type="button"
                onClick={() => setDepth(3)}
                className={`px-2 py-0.5 rounded-sm transition-colors ${
                  depth === 3
                    ? 'bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] font-bold'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
                }`}
              >
                {t('graph.depth.all')}
              </button>
            </div>

            {/* Filter Drawer Toggle */}
            <button
              type="button"
              onClick={() => setShowControlsDrawer((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-sm border transition-colors ${
                showControlsDrawer
                  ? 'border-[#1E40AF] dark:border-[#38BDF8] bg-[#1E40AF]/10 text-[#1E40AF] dark:text-[#38BDF8] font-semibold'
                  : 'border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#64748B]'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              {t('graph.controls.filters_btn')}
            </button>

            {/* Zoom & Fit Controls */}
            <div className="inline-flex items-center rounded-sm border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E]">
              <button
                type="button"
                onClick={() => handleZoom(1.25)}
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
                title={t('graph.controls.zoom_in')}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleZoom(0.8)}
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] border-x border-[#E2E8F0] dark:border-[#1E293B]"
                title={t('graph.controls.zoom_out')}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleResetView}
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
                title={t('graph.controls.reset_view')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            {compact && !inModal && (
              <button
                type="button"
                onClick={() => setIsExpandedModal(true)}
                className="p-1.5 rounded-sm border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#64748B] hover:text-[#1E40AF] dark:hover:text-[#38BDF8]"
                title={t('graph.controls.fullscreen')}
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
            {inModal && (
              <button
                type="button"
                onClick={() => setIsExpandedModal(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-xs text-[#0F172A] dark:text-[#F1F5F9]"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                {t('common.close')}
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Obsidian-Style Graph Filter & Color Bar */}
        {showControlsDrawer && (
          <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/60 dark:bg-[#111A2E]/60 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            {/* 1. Node & Edge Type Toggles */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8]">
                {t('graph.filter.nodes_and_edges')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowPosts((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-sm border text-[11px] ${
                    showPosts
                      ? 'border-[#1E40AF] bg-[#1E40AF]/10 text-[#1E40AF] dark:text-[#38BDF8] font-medium'
                      : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#64748B] opacity-60'
                  }`}
                >
                  <FileText className="w-3 h-3" />
                  {t('graph.filter.posts')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowTags((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-sm border text-[11px] ${
                    showTags
                      ? 'border-[#0284C7] bg-[#0284C7]/10 text-[#0284C7] dark:text-[#60A5FA] font-medium'
                      : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#64748B] opacity-60'
                  }`}
                >
                  <Hash className="w-3 h-3" />
                  {t('graph.filter.tags')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPostPostEdges((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-sm border text-[11px] ${
                    showPostPostEdges
                      ? 'border-[#1E40AF] bg-[#1E40AF]/10 text-[#1E40AF] dark:text-[#38BDF8] font-medium'
                      : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#64748B] opacity-60'
                  }`}
                  title={t('graph.filter.semantic_edges_tooltip')}
                >
                  {t('graph.filter.semantic_edges')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowTagTagEdges((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-sm border text-[11px] ${
                    showTagTagEdges
                      ? 'border-[#0284C7] bg-[#0284C7]/10 text-[#0284C7] dark:text-[#60A5FA] font-medium'
                      : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#64748B] opacity-60'
                  }`}
                >
                  {t('graph.filter.tag_cooccurrence')}
                </button>
              </div>
            </div>

            {/* 2. Color By Mode */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8]">
                {t('graph.color.label')}
              </div>
              <div className="inline-flex rounded-sm border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] p-0.5">
                <button
                  type="button"
                  onClick={() => setColorBy('type')}
                  className={`px-2.5 py-1 rounded-sm text-[11px] transition-colors ${
                    colorBy === 'type'
                      ? 'bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] font-bold'
                      : 'text-[#64748B]'
                  }`}
                >
                  {t('graph.color.by_type')}
                </button>
                <button
                  type="button"
                  onClick={() => setColorBy('cluster')}
                  className={`px-2.5 py-1 rounded-sm text-[11px] transition-colors ${
                    colorBy === 'cluster'
                      ? 'bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] font-bold'
                      : 'text-[#64748B]'
                  }`}
                >
                  {t('graph.color.by_cluster')}
                </button>
                <button
                  type="button"
                  onClick={() => setColorBy('activity')}
                  className={`px-2.5 py-1 rounded-sm text-[11px] transition-colors ${
                    colorBy === 'activity'
                      ? 'bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] font-bold'
                      : 'text-[#64748B]'
                  }`}
                >
                  {t('graph.color.by_activity')}
                </button>
              </div>
            </div>

            {/* 3. Degree Threshold & Personal Activity Filter */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8]">
                <span>{t('graph.degree.min_label')}</span>
                <span className="font-mono">{toPersianDigits(minDegree)}</span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={5}
                  step={1}
                  value={minDegree}
                  onChange={(e) => setMinDegree(Number(e.target.value))}
                  className="w-full accent-[#1E40AF] dark:accent-[#38BDF8]"
                />
                <button
                  type="button"
                  onClick={() => setOnlyMyActivity((v) => !v)}
                  className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-sm border text-[11px] ${
                    onlyMyActivity
                      ? 'border-[#CA8A04] bg-[#CA8A04]/15 text-[#A16207] dark:text-[#EAB308] font-bold'
                      : 'border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#64748B]'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  {t('graph.activity.my_history')}
                </button>
              </div>
            </div>

            {/* 4. Node Spotlight Search */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-[#64748B] dark:text-[#94A3B8]">
                {t('graph.search.label')}
              </div>
              <div className="relative">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={t('graph.search.placeholder')}
                  className="w-full px-2.5 py-1 text-xs rounded-sm border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B111E] text-[#0F172A] dark:text-[#F1F5F9] focus:outline-none focus:border-[#1E40AF]"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute left-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Main Split Body: Interactive Graph Canvas + Node Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Cytoscape Canvas Area */}
          <div
            className={`relative ${
              selectedNodeMeta && !compact
                ? 'lg:col-span-8'
                : 'lg:col-span-12'
            } ${canvasHeightClass}`}
          >
            <div ref={cyRef} className="w-full h-full" />

            {/* Edge Semantic Bridge Tooltip */}
            {hoveredEdgeMeta && (
              <div className="pointer-events-none absolute top-3 right-3 z-20 px-3 py-1.5 rounded-sm bg-[#0F172A]/90 dark:bg-[#111A2E]/95 text-[#F8FAFC] text-xs shadow-md border border-[#E2E8F0]/20 flex items-center gap-2">
                <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>{hoveredEdgeMeta.reasonLabel}</span>
              </div>
            )}

            {/* Compact Inspector Overlay if compact mode has a selected node */}
            {compact && selectedNodeMeta && (
              <div className="absolute bottom-3 inset-x-3 z-20 p-3 rounded-sm bg-[#F8FAFC]/95 dark:bg-[#111A2E]/95 backdrop-blur-md border border-[#E2E8F0] dark:border-[#1E293B] shadow-lg flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#1E40AF] dark:text-[#38BDF8] font-bold">
                    {selectedNodeMeta.nodeType === 'post' ? (
                      <FileText className="w-3 h-3 shrink-0" />
                    ) : (
                      <Hash className="w-3 h-3 shrink-0" />
                    )}
                    <span className="truncate">{selectedNodeMeta.label}</span>
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate mt-0.5">
                    {selectedNodeMeta.subtitle} •{' '}
                    {t('graph.inspector.connections_count', {
                      count: selectedNodeConnections.length,
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => navigateToSelected(selectedNodeMeta)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] text-xs font-bold hover:opacity-90"
                  >
                    <span>{t('graph.inspector.open_btn')}</span>
                    <ArrowUpLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    className="p-1 text-[#64748B] hover:text-[#0F172A]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Bottom Legend Bar */}
            <div className="pointer-events-none absolute bottom-2.5 right-3 z-10 flex flex-wrap items-center gap-3 px-2.5 py-1 rounded-sm bg-[#F8FAFC]/85 dark:bg-[#0B111E]/85 backdrop-blur-xs border border-[#E2E8F0] dark:border-[#1E293B] text-[10px] text-[#64748B] dark:text-[#94A3B8]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-[#1E40AF] dark:bg-[#38BDF8] inline-block" />
                {t('graph.legend.post')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rotate-45 bg-[#0284C7] dark:bg-[#60A5FA] inline-block" />
                {t('graph.legend.tag')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full border-2 border-[#CA8A04] inline-block" />
                {t('graph.legend.highlighted')}
              </span>
              <span className="hidden sm:inline text-[#64748B]/80">
                {t('graph.legend.hint')}
              </span>
            </div>
          </div>

          {/* Right/Left Side Inspector Drawer (Non-compact mode when a node is selected) */}
          {!compact && selectedNodeMeta && (
            <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-r border-[#E2E8F0] dark:border-[#1E293B] bg-[#F1F5F9]/75 dark:bg-[#111A2E]/75 p-4 flex flex-col justify-between max-h-[560px] overflow-y-auto">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-sm bg-[#1E40AF]/10 text-[#1E40AF] dark:text-[#38BDF8]">
                      {selectedNodeMeta.nodeType === 'post'
                        ? t('graph.inspector.type_post')
                        : t('graph.inspector.type_tag')}
                    </span>
                    <h4 className="mt-2 font-serif text-lg font-bold text-[#0F172A] dark:text-[#F1F5F9] leading-snug">
                      {selectedNodeMeta.label}
                    </h4>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                      {selectedNodeMeta.subtitle}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    className="p-1 rounded-sm text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
                    title={t('graph.inspector.close_tooltip')}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {selectedNodeMeta.nodeType === 'post' && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {selectedNodeMeta.hasRead && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-[#1E40AF]/15 text-[#1E40AF] dark:text-[#38BDF8] font-medium">
                        <Check className="w-3 h-3" />
                        {t('graph.inspector.read_badge')}
                      </span>
                    )}
                    {selectedNodeMeta.hasHighlight && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-[#CA8A04]/15 text-[#A16207] dark:text-[#EAB308] font-medium">
                        <Bookmark className="w-3 h-3" />
                        {t('graph.inspector.highlighted_badge')}
                      </span>
                    )}
                    {selectedNodeMeta.readingTime && (
                      <span className="text-[#64748B] dark:text-[#94A3B8]">
                        {t('post.reading_time', {
                          minutes: selectedNodeMeta.readingTime,
                        })}
                      </span>
                    )}
                    {selectedNodeMeta.createdAt && (
                      <span className="text-[#64748B] dark:text-[#94A3B8]">
                        • {formatDateShort(selectedNodeMeta.createdAt)}
                      </span>
                    )}
                  </div>
                )}

                {selectedNodeMeta.excerpt && (
                  <p className="text-xs leading-relaxed text-[#0F172A]/85 dark:text-[#F1F5F9]/85 bg-[#F8FAFC] dark:bg-[#0B111E] p-3 rounded-sm border border-[#E2E8F0] dark:border-[#1E293B]">
                    {selectedNodeMeta.excerpt}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => navigateToSelected(selectedNodeMeta)}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-sm bg-[#1E40AF] dark:bg-[#38BDF8] text-white dark:text-[#0B111E] text-xs font-bold hover:opacity-95 transition-opacity shadow-xs"
                >
                  <span>
                    {selectedNodeMeta.nodeType === 'post'
                      ? t('graph.inspector.read_full_post')
                      : t('graph.inspector.view_tag_page')}
                  </span>
                  <ArrowUpLeft className="w-4 h-4" />
                </button>

                <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#1E293B]">
                  <div className="flex items-center justify-between text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9] mb-2">
                    <span>{t('graph.inspector.semantic_bridges')}</span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      {t('graph.inspector.bridges_count', {
                        count: selectedNodeConnections.length,
                      })}
                    </span>
                  </div>

                  {selectedNodeConnections.length === 0 ? (
                    <p className="text-xs text-[#64748B]">
                      {t('graph.inspector.no_connections')}
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pl-1">
                      {selectedNodeConnections.map(({ node, edge }) => (
                        <div
                          key={edge.id}
                          className="group p-2 rounded-sm bg-[#F8FAFC] dark:bg-[#0B111E] border border-[#E2E8F0] dark:border-[#1E293B] hover:border-[#1E40AF] dark:hover:border-[#38BDF8] transition-colors flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() => handleFocusNode(node.id)}
                            className="text-right min-w-0 flex-1"
                          >
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] group-hover:text-[#1E40AF] dark:group-hover:text-[#38BDF8]">
                              {node.nodeType === 'post' ? (
                                <FileText className="w-3 h-3 shrink-0 text-[#1E40AF] dark:text-[#38BDF8]" />
                              ) : (
                                <Hash className="w-3 h-3 shrink-0 text-[#0284C7] dark:text-[#60A5FA]" />
                              )}
                              <span className="truncate">{node.label}</span>
                            </div>
                            <div className="text-[10px] text-[#64748B] dark:text-[#94A3B8] mt-0.5 truncate">
                              {edge.reasonLabel}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => navigateToSelected(node)}
                            className="p-1 rounded-sm text-[#64748B] hover:text-[#1E40AF] dark:hover:text-[#38BDF8]"
                            title={t('graph.inspector.open_direct')}
                          >
                            <ArrowUpLeft className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {renderGraphWorkspace(false)}

      {isExpandedModal && (
        <Portal>
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 md:p-8">
            <div className="w-full max-w-6xl">{renderGraphWorkspace(true)}</div>
          </div>
        </Portal>
      )}
    </>
  );
};
