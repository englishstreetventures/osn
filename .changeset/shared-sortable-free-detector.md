---
"@shared/sortable": patch
---

Free drags can take their own drop rule, and drop zones can switch off. `DragDropProvider` takes `freeCollisionDetector`, used for a free item's drag (`createDraggable`) in place of `pointerWithin`; with none given, free drags behave as before, and sortable rows never use it. `createDroppable(id, { enabled })` reads `enabled()` at each drag start and leaves out a zone that answers `false`: it is not measured and cannot be the drop target. Drop-zone refs and `DragTarget.node` now take any `Element`, so an SVG shape can be a zone. `CollisionDetector` and `DroppableOptions` are exported.
