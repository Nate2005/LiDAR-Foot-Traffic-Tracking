/**
 * Campus walkway router.
 *
 * Builds a graph from walkways.geojson and finds shortest paths with Dijkstra's
 * algorithm. Each walkway is a two-way edge weighted by its length in meters.
 * Works in the browser and in Node.
 */

export type NodeId = string;      // e.g. "N1"
export type WalkwayId = string;   // e.g. "edge_1"
export type Position = [number, number]; // [lon, lat]

/** Properties stored on each walkway feature in walkways.geojson. */
export interface WalkwayProperties {
  id: WalkwayId;
  start_node: NodeId;
  end_node: NodeId;
  /** Walking length in meters, used as the routing cost. */
  weight_m: number;
  /** Missing or true means usable by everyone; false means it's excluded for ADA routes. */
  accessible?: boolean;
  /** Current foot-traffic level for this segment, if known. */
  traffic_level?: 'low' | 'medium' | 'high';
  /** True if this walkway runs along a public street rather than campus paths. */
  on_street?: boolean;
   /** When true, walkways marked on_street: true are skipped. */
  avoidStreets?: boolean;
}

export interface WalkwayFeature {
  type: 'Feature';
  geometry: { type: 'LineString'; coordinates: Position[] };
  properties: WalkwayProperties;
}

export interface WalkwaysGeoJSON {
  type: 'FeatureCollection';
  features: WalkwayFeature[];
}

export interface RouteOptions {
  /** When true, walkways marked accessible: false are skipped. */
  accessibleOnly?: boolean;
 /** When true, walkways marked on_street: true are skipped. */
  avoidStreets?: boolean;
}

export interface RouteResult {
  /** Node IDs in travel order, from start to end. */
  nodes: NodeId[];
  /** Walkway IDs in travel order. */
  walkways: WalkwayId[];
  /** Total length in meters, rounded to 2 decimals. */
  distance: number;
  /** The full path as a single LineString, ready to draw on the map. */
  geometry: { type: 'LineString'; coordinates: Position[] };
}

/** Internal: a walkway with its coordinates, kept so routes can draw their geometry. */
interface Edge {
  id: WalkwayId;
  start: NodeId;
  end: NodeId;
  weight: number;
 accessible: boolean;
 onStreet: boolean;          
  coords: Position[];
}

/** Internal: one direction of travel along a walkway, stored in the adjacency list. */
interface Arc {
  to: NodeId;
  walkway: WalkwayId;
  weight: number;
  accessible: boolean;
  onStreet: boolean;
  /** True when travel goes end -> start, so the geometry must be reversed when drawn. */
  reversed: boolean;
}

/** Internal: how we reached a node during search, used to rebuild the path. */
interface Step {
  from: NodeId;
  walkway: WalkwayId;
  reversed: boolean;
}

interface HeapItem<T> {
  priority: number;
  value: T;
}

/**
 * Binary min-heap keyed by priority. Dijkstra uses it to always expand the
 * closest unvisited node next, in O(log n) instead of scanning every node.
 */
class MinHeap<T> {
  private items: HeapItem<T>[] = [];

  get size(): number {
    return this.items.length;
  }

  /** Adds an item and moves it up until the heap order is restored. */
  push(priority: number, value: T): void {
    const a = this.items;
    a.push({ priority, value });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1; // parent index
      const parent = a[p];
      const child = a[i];
      if (!parent || !child || parent.priority <= child.priority) break;
      a[p] = child;
      a[i] = parent;
      i = p;
    }
  }

  /** Removes and returns the smallest item, then moves the last item down to fix the heap. */
  pop(): HeapItem<T> | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (top === undefined || last === undefined) return top;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1; // left child
        const r = l + 1;     // right child
        let m = i;           // index of the smallest of i, l, r
        const cur = a[m];
        const left = a[l];
        const right = a[r];
        if (cur === undefined) break;
        if (l < a.length && left !== undefined && left.priority < cur.priority) m = l;
        const best = a[m];
        if (r < a.length && right !== undefined && best !== undefined && right.priority < best.priority) m = r;
        if (m === i) break;
        const x = a[i];
        const y = a[m];
        if (x === undefined || y === undefined) break;
        a[i] = y;
        a[m] = x;
        i = m;
      }
    }
    return top;
  }
}

/**
 * Graph of campus walkways. Build once with loadRouter(), then call route()
 * as often as needed. Construction is the expensive part.
 */
export class CampusRouter {
  private edges = new Map<WalkwayId, Edge>();
  private adj = new Map<NodeId, Arc[]>();

  constructor(walkways: WalkwaysGeoJSON) {
    for (const f of walkways.features) {
      const p = f.properties;
      const edge: Edge = {
        id: p.id,
        start: p.start_node,
        end: p.end_node,
        weight: p.weight_m,
        // Anything not explicitly false is treated as accessible.
        accessible: p.accessible !== false,
         onStreet: p.on_street === true, //anything not explicitly true is treated as off-street
        coords: f.geometry.coordinates,
      };
      this.edges.set(edge.id, edge);
      // Walkways are two-way, so add an arc in each direction.
      this.addArc(edge.start, edge.end, edge, false);
      this.addArc(edge.end, edge.start, edge, true);
    }
  }

  /** All node IDs in the graph. */
  get nodeIds(): NodeId[] {
    return [...this.adj.keys()];
  }

  /** Number of walkways loaded. */
  get walkwayCount(): number {
    return this.edges.size;
  }

  /** Adds one directed arc to the adjacency list. */
  private addArc(from: NodeId, to: NodeId, edge: Edge, reversed: boolean): void {
    let list = this.adj.get(from);
    if (!list) {
      list = [];
      this.adj.set(from, list);
    }
    list.push({
      to,
      walkway: edge.id,
      weight: edge.weight,
      accessible: edge.accessible,
      onStreet: edge.onStreet,
      reversed,
    });
  }

  /**
   * Shortest walking route between two node IDs (e.g. "N1", "N200").
   *
   * Returns null if either node is unknown or no route exists. With
   * accessibleOnly, walkways marked accessible: false are skipped, which can
   * make a route impossible even when a normal route exists.
   */
  route(startNode: NodeId, endNode: NodeId, options: RouteOptions = {}): RouteResult | null {
    const accessibleOnly = !!options.accessibleOnly;
    const avoidStreets = !!options.avoidStreets; 
    if (!this.adj.has(startNode) || !this.adj.has(endNode)) return null;

    if (startNode === endNode) {
      return {
        nodes: [startNode],
        walkways: [],
        distance: 0,
        geometry: { type: 'LineString', coordinates: [] },
      };
    }

    // Best known distance to each node, and how we got there.
    const dist = new Map<NodeId, number>([[startNode, 0]]);
    const prev = new Map<NodeId, Step>();
    // Nodes whose shortest distance is final.
    const done = new Set<NodeId>();
    const heap = new MinHeap<NodeId>();
    heap.push(0, startNode);

    while (heap.size > 0) {
      const item = heap.pop()!;
      const d = item.priority;
      const u = item.value;
      // The heap can hold stale entries for a node; skip any already finalized.
      if (done.has(u)) continue;
      done.add(u);
      if (u === endNode) break;

      for (const arc of this.adj.get(u) ?? []) {
        if (accessibleOnly && !arc.accessible) continue;
        if (avoidStreets && arc.onStreet) continue;
        if (done.has(arc.to)) continue;
        const nd = d + arc.weight;
        const best = dist.get(arc.to);
        // Found a shorter way to reach this node: record it and queue it.
        if (best === undefined || nd < best) {
          dist.set(arc.to, nd);
          prev.set(arc.to, { from: u, walkway: arc.walkway, reversed: arc.reversed });
          heap.push(nd, arc.to);
        }
      }
    }

    if (!done.has(endNode)) return null;

    // Walk backward from the end node to the start, collecting each step.
    const nodes: NodeId[] = [endNode];
    const walkways: WalkwayId[] = [];
    const steps: Step[] = [];
    for (let n = endNode; n !== startNode; ) {
      const step = prev.get(n);
      if (!step) return null; // should not happen if done.has(endNode)
      steps.unshift(step);
      walkways.unshift(step.walkway);
      nodes.unshift(step.from);
      n = step.from;
    }

    // Join the walkway geometries in travel order. Each segment after the
    // first skips its first point, which is the same as the previous segment's last point.
    const coordinates: Position[] = [];
    for (const step of steps) {
      const edge = this.edges.get(step.walkway)!;
      const pts = step.reversed ? [...edge.coords].reverse() : edge.coords;
      coordinates.push(...(coordinates.length ? pts.slice(1) : pts));
    }

    return {
      nodes,
      walkways,
      distance: Math.round((dist.get(endNode) ?? 0) * 100) / 100,
      geometry: { type: 'LineString', coordinates },
    };
  }
}

/** Convenience constructor, so callers don't need to use `new` directly. */
export function loadRouter(walkways: WalkwaysGeoJSON): CampusRouter {
  return new CampusRouter(walkways);
}