/**
 * The mouse button a drag is made with: the main one, or the secondary one, for a source that lets it drag. A file
 * explorer drops a drag of the secondary button by asking what to do, with a menu of Copy here, Move here and the like.
 */
export type DragButton = "main" | "secondary";
