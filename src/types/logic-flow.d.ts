declare module '@logicflow/core' {
  export default class LogicFlow {
    constructor(options: {
      container: HTMLElement
      grid?: boolean
      plugins?: any[]
      nodeTextEdit?: boolean
      edgeTextEdit?: boolean
      nodeTextDraggable?: boolean
      edgeTextDraggable?: boolean
      adjustNodePosition?: boolean
      snapline?: boolean
      allowMoveNode?: boolean
      allowMoveEdge?: boolean
      edgeType?: string
      overlapMode?: number
      keyboard?: Record<string, any>
      adjustEdge?: boolean
      style?: Record<string, any>
    })
    render(data?: any): void
    destroy(): void
    on(event: string, callback: Function): void
    off(event: string): void
    register(config: any): void
    setProperties(id: string, properties: any): void
    undo(): void
    redo(): void
    getGraphData(): any
    getPointByClient(x: number, y: number): {
      domOverlayPosition: { x: number; y: number }
      canvasOverlayPosition: { x: number; y: number }
    }
    addNode(nodeConfig: any): any
    addEdge(edgeConfig: any): any
    deleteEdge(edgeId: string): void
    deleteNode(nodeId: string): void
    clearData(): void
    getTransform(): { SCALE_X: number; SCALE_Y: number; TRANSLATE_X: number; TRANSLATE_Y: number }
    setTransform(transform: {
      SCALE_X?: number
      SCALE_Y?: number
      TRANSLATE_X?: number
      TRANSLATE_Y?: number
    }): void
    resetTransform(): void
    zoom(zoomSize?: number | boolean, point?: [number, number]): string
    resetZoom(): void
    translate(x: number, y: number): void
    translateCenter(): void
    fitView(verticalOffset?: number, horizontalOffset?: number): void
    setDefaultEdgeType(type: string): void
    focusOn(): void
    updateText(id: string, text: string): void
    getNodeModelById(nodeId: string): NodeModel
    graphModel: GraphModel
    extension: {
      miniMap: {
        init(config: { container: HTMLElement; width: number; height: number }): void
      }
    }
  }

  export class NodeModel {
    id: string
    type: string
    properties: Record<string, any>
    text: {
      value: string
      x: number
      y: number
      fontSize: number
      color: string
      textAlign: string
      textBaseline: string
    }
    initNodeData(data: any): void
    setProperties(properties: Record<string, any>): void
    getProperties(): Record<string, any>
    getNodeStyle(): Record<string, any>
  }

  export class RectNodeModel extends NodeModel {
    width: number
    height: number
    radius: number
    initNodeData(data: any): void
    setProperties(properties: Record<string, any>): void
    getProperties(): Record<string, any>
    getNodeStyle(): Record<string, any>
  }

  export class BezierEdgeModel {
    id: string
    type: string
    properties: Record<string, any>
    strokeWidth: number
    startPoint: { x: number; y: number }
    endPoint: { x: number; y: number }
    initEdgeData(data: any): void
    setProperties(properties: Record<string, any>): void
    getEdgeStyle(): Record<string, any>
    updateStartPoint(point: { x: number; y: number }): void
    updateEndPoint(point: { x: number; y: number }): void
  }

  export class PolylineEdgeModel extends BezierEdgeModel {
    initEdgeData(data: any): void
    setProperties(properties: Record<string, any>): void
    getEdgeStyle(): Record<string, any>
    getEdgePointPath(): string[]
    updateStartPoint(point: { x: number; y: number }): void
    updateEndPoint(point: { x: number; y: number }): void
  }

  export class BaseNode {
    props: any
    getShape(): any
    getText(): any
  }

  export class RectNode extends BaseNode {
    props: any
    getShape(): any
    getText(): any
  }

  export class BezierEdge extends BaseNode {
    props: any
    getShape(): any
    getText(): any
  }

  export class PolylineEdge extends BezierEdge {}

  export class GraphModel {
    nodes: NodeModel[]
    edges: any[]
  }

  export interface GraphConfigData {
    nodes: any[]
    edges: any[]
  }
}

declare module '@logicflow/extension' {
  export const DndPanel: any
  export const MiniMap: any
  export const Control: any
  export const SelectionSelect: any
}
