// Synthetic Next.js presentation ports; real translations and room transport remain static imports.
import {createElement} from "react";
import {createTranslator} from "@fixture-source/i18n/messages";
export const t=createTranslator("ru");
export default function FixtureLinkOrImage({src,...props}){
  return src===undefined?createElement("a",props):createElement("img",{...props,src:"/mark.svg"});
}
