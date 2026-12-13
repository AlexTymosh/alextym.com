import {createContext} from "react";
import type {SkinId} from "./music-skins";
/** Presentation-only context. No audio authority or file handles. */
export const MusicPanelSettingsContext=createContext<{open:()=>void;skin:SkinId}|null>(null);
