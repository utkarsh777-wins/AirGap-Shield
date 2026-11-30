import type { Observation, PerceptionAdapter, ScanFrame } from './PerceptionAdapter'
import { demoFields } from './mockScene'

export class MockPerceptionAdapter implements PerceptionAdapter {
  async init() {}
  async scan(frame: ScanFrame): Promise<Observation[]> { return frame.demo ? demoFields(frame.demo) : [] }
  dispose() {}
}
