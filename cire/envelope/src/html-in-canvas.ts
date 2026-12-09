/** A canvas whose drawable children can be drawn into its context. */
export interface DrawableCanvas extends HTMLCanvasElement {
  requestPaint?(): void;
  onpaint: ((this: HTMLCanvasElement, event: Event) => void) | null;
}

/** The source rectangle and drawn size of one element upload. */
export interface CopyElementImageConfig {
  sx?: number;
  sy?: number;
  swidth?: number;
  sheight?: number;
  width?: number;
  height?: number;
}

/** A WebGL2 context that can upload a drawable element into a texture. */
export interface ElementTextureContext extends WebGL2RenderingContext {
  texElementSubImage2D?(
    target: GLenum,
    level: GLint,
    xoffset: GLint,
    yoffset: GLint,
    element: Element,
    config?: CopyElementImageConfig,
  ): void;
}
