// A small reader for the S-expression text that KiCad files are made of.
// A list is an array whose first item is usually its name, e.g. ["at", "1.5", "2"].

export type SExpr = string | SExpr[];
export type SList = SExpr[];

export class SExprError extends Error {}

export function parseSExpr(text: string): SList {
  let pos = 0;
  const stack: SList[] = [];
  let root: SList | null = null;
  const length = text.length;
  while (pos < length) {
    const ch = text[pos];
    if (ch === "(") {
      const list: SList = [];
      if (stack.length > 0) {
        stack[stack.length - 1].push(list);
      } else if (root === null) {
        root = list;
      } else {
        break;
      }
      stack.push(list);
      pos++;
    } else if (ch === ")") {
      if (stack.length === 0) {
        throw new SExprError(`Unexpected ")" at character ${pos}.`);
      }
      stack.pop();
      pos++;
      if (stack.length === 0) {
        break;
      }
    } else if (ch === '"') {
      let value = "";
      pos++;
      while (pos < length && text[pos] !== '"') {
        if (text[pos] === "\\" && pos + 1 < length) {
          const next = text[pos + 1];
          value += next === "n" ? "\n" : next;
          pos += 2;
        } else {
          value += text[pos];
          pos++;
        }
      }
      pos++;
      addAtom(stack, value, pos);
    } else if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") {
      pos++;
    } else {
      const start = pos;
      while (pos < length && !" \n\r\t()\"".includes(text[pos])) {
        pos++;
      }
      addAtom(stack, text.slice(start, pos), pos);
    }
  }
  if (root === null) {
    throw new SExprError("The file is empty or is not a KiCad file.");
  }
  if (stack.length > 0) {
    throw new SExprError("The file ends too early. It may be cut off.");
  }
  return root;
}

function addAtom(stack: SList[], value: string, pos: number): void {
  if (stack.length === 0) {
    throw new SExprError(`Text outside of brackets at character ${pos}.`);
  }
  stack[stack.length - 1].push(value);
}

export function listName(list: SExpr): string | null {
  return Array.isArray(list) && typeof list[0] === "string" ? list[0] : null;
}

export function children(list: SList, name: string): SList[] {
  return list.filter((item): item is SList => Array.isArray(item) && item[0] === name);
}

export function child(list: SList, name: string): SList | null {
  return children(list, name)[0] ?? null;
}

export function atom(list: SList | null, index: number): string | null {
  if (list === null) {
    return null;
  }
  const value = list[index];
  return typeof value === "string" ? value : null;
}

export function num(list: SList | null, index: number, fallback = 0): number {
  const value = Number(atom(list, index));
  return Number.isFinite(value) ? value : fallback;
}

export function hasFlag(list: SList, flag: string): boolean {
  return list.includes(flag);
}

// Finds the value of a footprint or symbol property in both new ((property "Reference" "J1"))
// and old ((fp_text reference "J1")) styles.
export function propertyValue(list: SList, name: string): string | null {
  for (const item of children(list, "property")) {
    if (atom(item, 1)?.toLowerCase() === name.toLowerCase()) {
      return atom(item, 2);
    }
  }
  for (const item of children(list, "fp_text")) {
    if (atom(item, 1)?.toLowerCase() === name.toLowerCase()) {
      return atom(item, 2);
    }
  }
  return null;
}
