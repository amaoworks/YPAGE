import { pinyin } from "pinyin-pro";

const han = /\p{Script=Han}/u;
export type PinyinForms = { full: string; initials: string };

export function charToPinyin(char: string): string {
  return han.test(char) ? toPinyinForms(char).full : "";
}

export function toPinyinForms(text: string): PinyinForms {
  const lower = text.toLowerCase();
  if (!han.test(lower)) return { full: lower, initials: lower };
  const parts = pinyin(lower, { toneType: "none", type: "array", v: true, nonZh: "consecutive" });
  return {
    full: parts.join(""),
    initials: parts.flatMap((part) => (part.match(/[a-z0-9]+/g) ?? []).map((word) => word[0])).join(""),
  };
}
