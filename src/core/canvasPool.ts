export class CanvasPool {
  private readonly available: HTMLCanvasElement[]

  constructor(capacity: number, width: number, height: number) {
    this.available = Array.from({ length: capacity }, () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      return canvas
    })
  }

  acquire() { return this.available.pop() }

  release(canvas: HTMLCanvasElement) { this.available.push(canvas) }

  // Call after draining all outstanding leases.
  dispose() {
    for (const canvas of this.available) canvas.width = canvas.height = 0
    this.available.length = 0
  }
}
