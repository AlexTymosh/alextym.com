import type {Scene} from "./types";

export const RETIRED_INTERIORS = ["film_strip", "gaming_club", "umbrellas", "cars", "art_gallery", "memory_wall"] as const;
export const RETIRED_LAYOUTS = ["film_strip", "gaming_club", "umbrellas", "cars", "gallery", "polaroid"] as const;
export function retiredInterior(value: string): boolean {
  return RETIRED_INTERIORS.some(id => id === value);
}
export function retiredLayout(value: string): boolean {
  return RETIRED_LAYOUTS.some(id => id === value);
}
export function sceneAllowed(scene: Scene, previous?: Scene): boolean {
  const layout = scene.layout ?? "table";
  return (!retiredInterior(scene.background) || scene.background === previous?.background)
    && (!retiredLayout(layout) || layout === (previous?.layout ?? "table"));
}
