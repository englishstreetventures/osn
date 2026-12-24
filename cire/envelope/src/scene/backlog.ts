const MOST_WAITING = 2;

/** The frames handed to the graphics chip that it has not finished. */
export interface Backlog {
  /** Whether so many wait that another would only join the queue. */
  full(): boolean;
  /** Counts the frame just drawn. */
  add(): void;
}

/**
 * A page can be offered a new frame every 16 ms while the chip takes half a
 * second over each, and then the queue grows without end and nothing on the
 * page answers. A fence after each frame says when the chip is done with it.
 */
export function createBacklog(gl: WebGL2RenderingContext): Backlog {
  const waiting: WebGLSync[] = [];
  return {
    full() {
      while (waiting[0] && gl.getSyncParameter(waiting[0], gl.SYNC_STATUS) === gl.SIGNALED) {
        gl.deleteSync(waiting[0]);
        waiting.shift();
      }
      return waiting.length >= MOST_WAITING;
    },
    add() {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (fence) waiting.push(fence);
      gl.flush();
    },
  };
}
