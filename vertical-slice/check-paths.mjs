#!/usr/bin/env node
// Verifies every Target, PropertyPath, Path, Action, CollectionPath, and contextPath
// in annotation.xml and manifest.json against contract/metadata.xml.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const rootDir = process.argv[2] || "vertical-slice/ZMM_STOCK_ADJ";
const metaBuf = readFileSync(join(rootDir, "contract", "metadata.xml"));
const appMetaBuf = readFileSync(join(rootDir, "app", "webapp", "localService", "mainService", "metadata.xml"));
const ann = readFileSync(join(rootDir, "app", "webapp", "annotations", "annotation.xml"), "utf8");
const manifest = JSON.parse(readFileSync(join(rootDir, "app", "webapp", "manifest.json"), "utf8"));
const meta = metaBuf.toString("utf8");

const sha = (b) => createHash("sha256").update(b).digest("hex");
const errors = [];
if (sha(metaBuf) !== sha(appMetaBuf)) errors.push("metadata.xml mismatch between contract/ and app/");

// Parse entity types, properties, navigation properties, entity sets, actions
const entityTypes = new Map();
for (const m of meta.matchAll(/<EntityType Name="([^"]+)">([\s\S]*?)<\/EntityType>/g)) {
  const props = new Set([...m[2].matchAll(/<Property Name="([^"]+)"/g)].map((x) => x[1]));
  const navs = new Map([...m[2].matchAll(/<NavigationProperty Name="([^"]+)" Type="(?:Collection\()?[^")]+\.([^")]+)\)?/g)].map((x) => [x[1], x[2]]));
  entityTypes.set(m[1], { props, navs });
}
const entitySets = new Map([...meta.matchAll(/<EntitySet Name="([^"]+)" EntityType="[^"]+\.([^"]+)"/g)].map((x) => [x[1], x[2]]));
const actions = new Set([...meta.matchAll(/<Action Name="([^"]+)"/g)].map((x) => x[1]));
const complexTypes = new Map();
for (const m of meta.matchAll(/<ComplexType Name="([^"]+)">([\s\S]*?)<\/ComplexType>/g)) {
  complexTypes.set(m[1], new Set([...m[2].matchAll(/<Property Name="([^"]+)"/g)].map((x) => x[1])));
}

// Check Targets in annotation.xml
for (const m of ann.matchAll(/<Annotations Target="([^"]+)">/g)) {
  const target = m[1];
  if (target.startsWith("SELF.") && target.includes("(")) {
    const am = target.match(/^SELF\.(\w+)\(SELF\.(\w+)\)(?:\/(\w+))?$/);
    if (!am) { errors.push(`Bad action target: ${target}`); continue; }
    if (!actions.has(am[1])) errors.push(`Unknown action in target: ${target}`);
    if (!entityTypes.has(am[2])) errors.push(`Unknown type in action target: ${target}`);
  } else if (target.startsWith("SELF.")) {
    const [typeName, propName] = target.slice(5).split("/");
    const et = entityTypes.get(typeName);
    if (!et) { errors.push(`Unknown EntityType target: ${target}`); continue; }
    if (propName && !et.props.has(propName)) errors.push(`Unknown property in target: ${target}`);
  }
}

// Check CollectionPath values
for (const m of ann.matchAll(/Property="CollectionPath" String="([^"]+)"/g)) {
  if (!entitySets.has(m[1])) errors.push(`Unknown CollectionPath entitySet: ${m[1]}`);
}

// Check DataFieldForAction Action references
for (const m of ann.matchAll(/Property="Action" String="(?:SELF|com\.sap\.gateway\.srvd\.[^"]+)\.([^"]+)"/g)) {
  if (!actions.has(m[1])) errors.push(`Unknown UI.DataFieldForAction: ${m[1]}`);
}

// Check manifest contextPaths
for (const [tName, t] of Object.entries(manifest["sap.ui5"].routing.targets)) {
  const cp = t.options.settings.contextPath;
  const segs = cp.replace(/^\//, "").split("/");
  let curType = entitySets.get(segs[0]);
  if (!curType) { errors.push(`manifest target ${tName}: unknown root entitySet ${segs[0]}`); continue; }
  for (let i = 1; i < segs.length; i++) {
    const nextType = entityTypes.get(curType)?.navs.get(segs[i]);
    if (!nextType) { errors.push(`manifest target ${tName}: unknown nav ${segs[i]} on ${curType}`); break; }
    curType = nextType;
  }
}

// Check property paths inside each <Annotations Target="SELF.<Type>"> block
for (const m of ann.matchAll(/<Annotations Target="SELF\.(\w+)">([\s\S]*?)<\/Annotations>/g)) {
  const et = entityTypes.get(m[1]);
  if (!et) continue;
  for (const pm of m[2].matchAll(/<PropertyPath>([^<]+)<\/PropertyPath>/g)) {
    if (!et.props.has(pm[1])) errors.push(`${m[1]}: unknown PropertyPath ${pm[1]}`);
  }
  for (const vm of m[2].matchAll(/Property="(?:Value|Criticality)" Path="([^"]+)"/g)) {
    if (!et.props.has(vm[1])) errors.push(`${m[1]}: unknown Path ${vm[1]}`);
  }
}

if (errors.length) {
  console.error(`PATH CHECK FAILED (${errors.length}):\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log(`PATH CHECK OK: ${entitySets.size} entitySets, ${entityTypes.size} entityTypes, ${actions.size} actions, metadata SHA256=${sha(metaBuf).slice(0, 16)}...`);
