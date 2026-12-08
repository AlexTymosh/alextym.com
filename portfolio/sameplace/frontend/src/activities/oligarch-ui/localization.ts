import {MESSAGES} from "./messages.ru";
import {NUMBER_LOCALES,type OligarchLocale} from "./presentation-preferences";

export type MessageKey = keyof typeof MESSAGES;
export function translator(locale:OligarchLocale){
  return (key:MessageKey):string=>MESSAGES[key][locale]??MESSAGES[key].ru;
}
export function formatMoney(locale:OligarchLocale,value:number,currency:string):string {
  return `${new Intl.NumberFormat(NUMBER_LOCALES[locale]).format(value)} ${currency==="UAH"?"\u20b4":currency}`;
}
export function formatCompact(locale:OligarchLocale,value:number):string {
  return new Intl.NumberFormat(NUMBER_LOCALES[locale],{notation:"compact",maximumFractionDigits:1}).format(value);
}
/** Do not render arbitrary remote error messages or expose private command details. */
export function errorKey(cause:unknown):MessageKey {
  const e=cause&&typeof cause==="object"?cause as Record<string,unknown>:{};
  const code=typeof e.code==="string"?e.code:typeof e.message==="string"?e.message:"";
  if(code==="COMMAND_OUTCOME_UNKNOWN"||code==="RETRY_REALTIME")return "error_unknown";
  if(code==="STALE_VERSION"||code==="CONTROLLER_STALE"||code==="DEADLINE_EXPIRED"||e.status===409)return "error_stale";
  if(e.status===401||e.status===403||code==="ACCESS_DENIED")return "error_denied";
  if(e.status===422||code==="ILLEGAL_ACTION")return "error_invalid";
  if(e.status===429||code==="RATE_LIMIT")return "error_rate";
  return "error_generic";
}

const JOURNAL_LABELS = Object.freeze({
  bank_credit:"journal_credit",bank_debit:"journal_debit",transfer:"journal_transfer",purchase:"purchase",build:"build",auction_build:"journal_auction_build",sell_building:"journal_sell",mortgage:"journal_mortgage",redeem:"journal_redeem",liquidate_group:"journal_liquidation",bankruptcy:"journal_bankruptcy",auction_purchase:"journal_auction_purchase",trade:"journal_trade",counter_penalty:"journal_penalty",
} satisfies Record<string,MessageKey>);
export function journalKey(kind:unknown):MessageKey {
  return typeof kind==="string"&&Object.prototype.hasOwnProperty.call(JOURNAL_LABELS,kind)?JOURNAL_LABELS[kind as keyof typeof JOURNAL_LABELS]:"journal_unknown";
}
