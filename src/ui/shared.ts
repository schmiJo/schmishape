import { startSketch } from '../sketch/controller';
import type { Plane } from '../sketch/geometry';
import { leaveDialog } from '../features/dialog';

export function beginSketchOn(plane: Plane) {
  void leaveDialog().then(() => startSketch(plane));
}
