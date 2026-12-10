"use client";
import Image,{type StaticImageData} from "next/image";
import {useMemo,useState} from "react";
import {cataloguePreviewUrl} from "./preview-svg";
import {layeredCover} from "./layered-cover";
import type {CatalogueCover} from "../client";
import cover_apartment from "./previews/apartment.webp";
import cover_art_gallery from "./previews/art_gallery.webp";
import cover_bar_counter from "./previews/bar_counter.webp";
import cover_beach from "./previews/beach.webp";
import cover_card_club from "./previews/card_club.webp";
import cover_cars from "./previews/cars.webp";
import cover_default from "./previews/default.webp";
import cover_film_strip from "./previews/film_strip.webp";
import cover_gaming_club from "./previews/gaming_club.webp";
import cover_garage from "./previews/garage.webp";
import cover_gazebo_v19 from "./previews/gazebo_v19.webp";
import cover_kindergarten_boat from "./previews/kindergarten_boat.webp";
import cover_matrix from "./previews/matrix.webp";
import cover_memory_wall from "./previews/memory_wall.webp";
import cover_memory_wall_v11 from "./previews/memory_wall_v11.webp";
import cover_umbrellas from "./previews/umbrellas.webp";
import cover_window_house from "./previews/window_house.webp";
const covers:Record<string,StaticImageData>={apartment:cover_apartment,art_gallery:cover_art_gallery,bar_counter:cover_bar_counter,beach:cover_beach,card_club:cover_card_club,cars:cover_cars,default:cover_default,film_strip:cover_film_strip,gaming_club:cover_gaming_club,garage:cover_garage,gazebo_v19:cover_gazebo_v19,kindergarten_boat:cover_kindergarten_boat,matrix:cover_matrix,memory_wall:cover_memory_wall,memory_wall_v11:cover_memory_wall_v11,umbrellas:cover_umbrellas,window_house:cover_window_house};
export function RoomCover({interior,published,capacity}:{interior?:string;published?:CatalogueCover;capacity?:number}){
 const valid=published&&Number.isSafeInteger(published.revision)&&published.revision>0&&typeof published.asset==="string"&&Object.prototype.hasOwnProperty.call(covers,published.asset);
 const asset=valid?published.asset:interior;
 const selected=layeredCover(asset,capacity)??(asset&&Object.prototype.hasOwnProperty.call(covers,asset)?covers[asset]:cover_default);
 const snapshot=valid?published.preview:undefined;
 const generated=useMemo(()=>cataloguePreviewUrl(asset,snapshot),[asset,snapshot]);
 return generated?<GeneratedCover key={generated} src={generated} selected={selected}/>:<CoverImage key={selected.src} selected={selected}/>;
}
function GeneratedCover({src,selected}:{src:string;selected:StaticImageData}){
 const [failed,setFailed]=useState(false);
 if(failed)return <CoverImage key={selected.src} selected={selected}/>;
 // Self-contained, allowlisted SVG data image. Native lazy decoding avoids the
 // optimizer and keeps this separate from any interactive scene renderer.
 // eslint-disable-next-line @next/next/no-img-element
 return <img src={src} alt="" width={640} height={360} loading="lazy" decoding="async" draggable={false} style={{display:"block",width:"100%",height:"100%",objectFit:"cover"}} onError={()=>setFailed(true)}/>;
}
function CoverImage({selected}:{selected:StaticImageData}){
 const [failed,setFailed]=useState<StaticImageData|null>(null);
 if(failed===cover_default)return <div aria-hidden="true" style={{aspectRatio:"16/9",background:"var(--hub-raised)"}}/>;
 return <Image src={failed===selected?cover_default:selected} alt="" width={640} height={360} loading="lazy" unoptimized draggable={false} style={{display:"block",width:"100%",height:"100%",objectFit:"cover"}} onError={()=>setFailed(failed===selected?cover_default:selected)}/>;
}
