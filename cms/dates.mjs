import {HttpError} from "./model.mjs";

const tokyo = new Intl.DateTimeFormat("en-CA", {
  timeZone:"Asia/Tokyo", year:"numeric", month:"2-digit", day:"2-digit"
});

export function tokyoDay(now = new Date()) {
  const parts=Object.fromEntries(tokyo.formatToParts(now).map(({type,value})=>[type,value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function dateOverride(value = "") {
  if(typeof value==="string" && (value==="" ||
     (/^\d{4}-\d{2}-\d{2}$/.test(value) && value.slice(0,4)!=="0000" &&
      new Date(value+"T00:00:00Z").toJSON()?.slice(0,10)===value))) return value;
  throw new HttpError(400,"公開日は有効な日付を指定してください。");
}

export function restoreDateSettings(historical, current) {
  return {...historical,publishedOnOverride:current.publishedOnOverride??""};
}

export function releaseDates(payload, previous, target, updateDate, day) {
  if(payload.deleted) return payload;
  const entry={...payload.entry};
  delete entry.publishedOn;
  delete entry.updatedOn;
  const correction=payload.publishedOnOverride || "";
  const published=correction || previous?.publishedOn || (target==="production"?day:"");
  const updated=target==="production" && previous && updateDate ? day : previous?.updatedOn;
  if(published) entry.publishedOn=published;
  if(updated) entry.updatedOn=updated;
  return {...payload,entry};
}
