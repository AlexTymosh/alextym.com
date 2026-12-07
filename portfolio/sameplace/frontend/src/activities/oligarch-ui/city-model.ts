/** Resolve local presentation metadata only for the exact authoritative edition. */
import {object, type Board} from "./board-model";
import {ZAPORIZHZHIA} from "./zaporizhzhia.generated";

export type City = typeof ZAPORIZHZHIA;
export type CityLocale = keyof City["titles"];

export function readCity(board:Board, projection:unknown):City|null {
  const ed=object(object(projection)?.edition), city=ZAPORIZHZHIA;
  if(!ed||ed.id!==city.edition_id||ed.version!==city.edition_version||ed.digest!==city.economic_digest||board.digest!==city.economic_digest||board.cells.length!==city.cells.length)return null;
  if(!board.cells.every((cell,i)=>cell.position===i&&cell.kind===city.cells[i].kind&&(!cell.asset||cell.asset.cell===city.cells[i].id)))return null;
  return city;
}

export function cellLabel(city:City|null, position:number, locale:CityLocale="ru"):string|null {
  if(!city||!Number.isSafeInteger(position)||position<0||position>=city.cells.length)return null;
  return city.cells[position].labels[locale]??city.cells[position].labels[city.default_locale];
}
