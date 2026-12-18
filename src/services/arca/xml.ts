import { DOMParser } from "@xmldom/xmldom";
import { ArcaTransportError } from "./errors.js";

/** An XML element reduced to what the SOAP answers need: local name, text and children. */
export interface XmlElement {
  name: string;
  text: string;
  children: XmlElement[];
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_SECTION_NODE = 4;

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface DomNode {
  nodeType: number;
  localName?: string | null;
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<DomNode>;
}

function toElement(node: DomNode): XmlElement {
  const children: XmlElement[] = [];
  let text = "";

  for (let index = 0; index < node.childNodes.length; index++) {
    const child = node.childNodes[index];
    if (child.nodeType === ELEMENT_NODE) {
      children.push(toElement(child));
    } else if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_SECTION_NODE) {
      text += child.nodeValue ?? "";
    }
  }

  const name = node.localName ?? node.nodeName.replace(/^.*:/, "");
  return { name, text: children.length > 0 ? "" : text.trim(), children };
}

/**
 * Parses an XML document and drops namespaces: ARCA's own examples mix the
 * casing of the WSFEv1 namespace (`FEV1` and `fev1`), so elements are matched
 * by local name only. Malformed XML throws an `ArcaTransportError`.
 */
export function parseXml(xml: string): XmlElement {
  let documentElement: DomNode | null | undefined;
  try {
    const document = new DOMParser({
      onError: (level, message) => {
        if (level !== "warning") throw new Error(message);
      },
    }).parseFromString(xml, "text/xml");
    documentElement = document.documentElement as unknown as DomNode | null;
  } catch {
    documentElement = undefined;
  }

  if (!documentElement) {
    throw new ArcaTransportError("ARCA devolvió una respuesta que no es XML válido.", "BAD_XML");
  }
  return toElement(documentElement);
}

export function child(element: XmlElement | undefined, name: string): XmlElement | undefined {
  return element?.children.find((candidate) => candidate.name === name);
}

export function childrenNamed(element: XmlElement | undefined, name: string): XmlElement[] {
  return element?.children.filter((candidate) => candidate.name === name) ?? [];
}

/** Follows a path of local names, for example `["Body", "FEDummyResponse"]`. */
export function descend(element: XmlElement | undefined, path: string[]): XmlElement | undefined {
  return path.reduce<XmlElement | undefined>((current, name) => child(current, name), element);
}

export function textOf(element: XmlElement | undefined, name: string): string | undefined {
  return child(element, name)?.text;
}
