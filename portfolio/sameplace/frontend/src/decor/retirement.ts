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

// Historical IDs remain decodable; their removed artwork falls back to active templates.
export function displayInterior(value: string | undefined): string | undefined {
  if (value === "memory_wall") return "memory_wall_v11";
  return value !== undefined && retiredInterior(value) ? "window_house" : value;
}

type StageLayout = Exclude<NonNullable<Scene["layout"]>, "table">;
export function displayLayout(value: StageLayout): StageLayout {
  // Preserve the existing game-adjacent and system-surface fallback for active layered rooms.
  if (value === "memory_wall_v11" || value === "gazebo_v19") return "polaroid";
  return value !== "polaroid" && retiredLayout(value) ? "windows" : value;
}
