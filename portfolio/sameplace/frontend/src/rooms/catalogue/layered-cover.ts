// Static capacity-aware catalogue art. No room renderer or runtime lookup.
import type {StaticImageData} from "next/image";
import gazebo_v19_2 from "./previews/gazebo_v19-2.webp";
import gazebo_v19_3 from "./previews/gazebo_v19-3.webp";
import gazebo_v19_4 from "./previews/gazebo_v19-4.webp";
import gazebo_v19_5 from "./previews/gazebo_v19-5.webp";
import gazebo_v19_6 from "./previews/gazebo_v19-6.webp";
import memory_wall_v11_2 from "./previews/memory_wall_v11-2.webp";
import memory_wall_v11_3 from "./previews/memory_wall_v11-3.webp";
import memory_wall_v11_4 from "./previews/memory_wall_v11-4.webp";
import memory_wall_v11_5 from "./previews/memory_wall_v11-5.webp";
import memory_wall_v11_6 from "./previews/memory_wall_v11-6.webp";
import memory_wall_v11_7 from "./previews/memory_wall_v11-7.webp";
import memory_wall_v11_8 from "./previews/memory_wall_v11-8.webp";
import memory_wall_v11_9 from "./previews/memory_wall_v11-9.webp";
import memory_wall_v11_10 from "./previews/memory_wall_v11-10.webp";
const layered:Record<string,Readonly<Partial<Record<number,StaticImageData>>>>={
 gazebo_v19:{2:gazebo_v19_2,3:gazebo_v19_3,4:gazebo_v19_4,5:gazebo_v19_5,6:gazebo_v19_6},
 memory_wall_v11:{2:memory_wall_v11_2,3:memory_wall_v11_3,4:memory_wall_v11_4,5:memory_wall_v11_5,6:memory_wall_v11_6,7:memory_wall_v11_7,8:memory_wall_v11_8,9:memory_wall_v11_9,10:memory_wall_v11_10},
};
export function layeredCover(asset:unknown,capacity:unknown):StaticImageData|undefined {
 if(typeof asset!=="string"||!Object.prototype.hasOwnProperty.call(layered,asset)||typeof capacity!=="number"||!Number.isInteger(capacity)||capacity<2||capacity>10)return undefined;
 return layered[asset][capacity];
}
