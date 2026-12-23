"use strict";
// node --test test/ (npm test): DeviceHelper functions run on a stubbed graph service, no hub and no install needed.
// build/DeviceHelper.js is an ES module the viewer bundles: it is turned into CommonJS here, its imports given stubs.
// Two cases: a classic hub (ref.childrenIds lists every child) and a converted hub where a relation of more than 256
// children is not listed with its node (ref.childrenIds leaves it out, getChildrenIds() throws 'children-not-listed',
// the ids come from relation.getChildrenIdsAsync()).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

/** a Str / Val of spinal-core: _data, get(), and toString() as Str gives it (so `str == "av"` is true) */
class V {
	constructor(value) {
		this._data = value;
	}
	get() {
		return this._data;
	}
	toString() {
		return String(this._data);
	}
}
const idOf = (id) => (id && typeof id === "object" ? id.get() : id);

function makeGraph(notListed) {
	const nodes = new Map();
	let next = 1;
	const calls = { async: 0 };
	const node = (id) => {
		const n = nodes.get(idOf(id));
		if (!n) throw new Error(`no node ${idOf(id)}`);
		return n;
	};
	const add = (info) => {
		const id = `n${next++}`;
		nodes.set(id, { id, info: { ...info, id }, rels: new Map(), parents: new Map() });
		return id;
	};
	const link = (parentId, childId, rel) => {
		const p = node(parentId);
		const c = node(childId);
		if (!p.rels.has(rel)) p.rels.set(rel, []);
		p.rels.get(rel).push(c.id);
		if (!c.parents.has(rel)) c.parents.set(rel, []);
		c.parents.get(rel).push(p.id);
	};
	const notListedError = (name) => Object.assign(new Error(`relation ${name} not listed`), { code: "children-not-listed" });
	// the ref of the graph service: info fields as models, childrenIds without the relations not listed (2.0.1)
	const ref = (id) => {
		const n = node(id);
		const r = {};
		for (const [k, v] of Object.entries(n.info)) r[k] = new V(v);
		r.childrenIds = [];
		for (const [name, ids] of n.rels) if (!notListed.has(name)) r.childrenIds.push(...ids);
		return r;
	};
	const realNode = (id) => {
		const n = node(id);
		return {
			info: { id: new V(n.id) },
			getRelationNames: () => [...n.rels.keys()],
			getChildrenIds() {
				const out = [];
				for (const [name, ids] of n.rels) {
					if (notListed.has(name)) throw notListedError(name);
					out.push(...ids);
				}
				return out;
			},
			_getRelation(name) {
				const ids = n.rels.get(name);
				if (!ids) return undefined;
				return {
					getChildrenIds() {
						if (notListed.has(name)) throw notListedError(name);
						return ids.slice();
					},
					async getChildrenIdsAsync() {
						calls.async += 1;
						return ids.slice();
					},
				};
			},
		};
	};
	const listOf = (map, id, rel) => (map === "parents" ? node(id).parents : node(id).rels).get(rel) || [];
	const SpinalGraphService = {
		getContext: () => ({ info: { id: new V("ctx") } }),
		getRealNode: (id) => (nodes.has(idOf(id)) ? realNode(id) : undefined),
		getRealNodeAsync: async (id) => (nodes.has(idOf(id)) ? realNode(id) : undefined),
		getChildrenIds: (id) => realNode(id).getChildrenIds(),
		getNodeAsync: async (id) => ref(id),
		getParents: async (id, rel) => listOf("parents", id, rel).map(ref),
		getChildren: async (id, rel) => listOf("rels", id, rel).map(ref),
		createNode: (info) => add(info),
		addChildInContext: async (parentId, childId, contextId, rel) => {
			link(parentId, childId, rel);
			return realNode(childId);
		},
		_addNode() {},
	};
	return { SpinalGraphService, add, link, node, calls, childrenOf: (id, rel) => listOf("rels", id, rel) };
}

/** build/DeviceHelper.js (and childrenIds.js, constants.js) as CommonJS, with these stubs for its imports */
function loadDeviceHelper(SpinalGraphService) {
	const stubs = {
		"spinal-core-connectorjs_type": { FileSystem: {} },
		axios: {},
		"spinal-env-viewer-plugin-documentation-service": {},
		"spinal-env-viewer-graph-service": {
			SpinalGraphService,
			SpinalContext: class {},
			SpinalNode: class {},
			SPINAL_RELATION_PTR_LST_TYPE: "PtrLst",
			SPINAL_RELATION_LST_PTR_TYPE: "LstPtr",
		},
		"spinal-env-viewer-plugin-event-emitter": { spinalEventEmitter: { on() {}, emit() {} } },
	};
	const files = { "build/DeviceHelper.js": null, "build/childrenIds.js": null, "constants.js": null };
	const load = (file) => {
		if (files[file]) return files[file];
		const names = [];
		const src = fs
			.readFileSync(path.join(ROOT, file), "utf8")
			.replace(/^import\s+(\w+)\s+from\s+"([^"]+)";/gm, "const $1 = __def(require(\"$2\"));")
			.replace(/^import\s+\{([^}]+)\}\s+from\s+"([^"]+)";/gm, "const {$1} = require(\"$2\");")
			.replace(/^export\s+(async\s+function|function|const|class)\s+(\w+)/gm, (m, k, n) => (names.push(n), `${k} ${n}`))
			.replace(/^export\s+\{([^}]+)\};/gm, (m, list) => (names.push(...list.split(",").map((x) => x.trim())), ""));
		if (/^\s*(import|export)\s/m.test(src)) throw new Error(`${file}: an import or export was not turned into CommonJS`);
		const exports = {};
		files[file] = exports;
		const dir = path.dirname(file);
		const req = (name) => {
			if (name.startsWith(".")) return load(path.normalize(path.join(dir, name)).replace(/\\/g, "/") + ".js");
			if (!(name in stubs)) throw new Error(`no stub for ${name}`);
			return stubs[name];
		};
		const body = `const __def = (m) => (m && m.default !== undefined ? m.default : m);\n${src}\n${names.map((n) => `exports.${n} = ${n};`).join("\n")}`;
		new Function("require", "exports", body)(req, exports);
		return exports;
	};
	return load("build/DeviceHelper.js").DeviceHelper;
}

// the profile: item list, and bacnet values > value groups > values (info.IDX 0..n-1)
const GROUPS = [
	["hasNetworkValues", "networkValues", "hasNetworkValue", "NV"],
	["hasAnalogValues", "analogValues", "hasAnalogValue", "AV"],
	["hasBinaryValues", "binaryValues", "hasBinaryValue", "BV"],
	["hasMultiStateValues", "multiStateValues", "hasMultiStateValue", "MSV"],
	["hasAnalogOutputs", "analogOutputs", "hasAnalogOutput", "AO"],
];
const VALUES = 8;
const NOT_LISTED = new Set(GROUPS.map((g) => g[2]));

function buildProfile(g) {
	const profile = g.add({ name: "profile", type: "deviceProfile" });
	const itemList = g.add({ name: "Item_list", type: "itemList" });
	g.link(profile, itemList, "hasItemList");
	const bacnetValues = g.add({ name: "Bacnet values", type: "bacnetValues" });
	g.link(profile, bacnetValues, "hasBacnetValues");
	const values = {};
	for (const [rel, type, valueRel, prefix] of GROUPS) {
		const group = g.add({ name: type, type });
		g.link(bacnetValues, group, rel);
		values[prefix] = [];
		for (let i = 0; i < VALUES; i++) {
			const v = g.add({ name: `${prefix}${i}`, type: `${type}Value`, IDX: String(i) });
			g.link(group, v, valueRel);
			values[prefix].push(v);
		}
	}
	return { profile, itemList, bacnetValues, values };
}

// a BOG table as itemList.vue gives it (info.tab of the temp node: models)
const link = (type, idx, suite) => ({ type: new V(type), idx: new V(String(idx)), suite: new V(String(suite)) });
const BOG = [
	{
		name: new V("FC_1"),
		links: [link("nv", 2, 0), link("av", 1, 3), link("bv", 5, 0), link("mv", 7, 2)],
	},
	{ name: new V("CG_1"), links: [link("nv", 1, 0)] },
	{ name: new V("ZZ_1"), links: [link("nv", 1, 0)] },
	{ name: new V("L_2"), links: [] },
];

for (const [label, notListed] of [
	["classic hub", new Set()],
	["converted hub, value relations not listed", NOT_LISTED],
]) {
	test(`generateItemFromBOG links the values of the BOG table (${label})`, async () => {
		const g = makeGraph(notListed);
		const DeviceHelper = loadDeviceHelper(g.SpinalGraphService);
		DeviceHelper.create_Attributes = async () => {};
		const { itemList, values } = buildProfile(g);
		// ref.childrenIds, what the 4 reads used before d7a2289: nothing when the values are not listed
		const nvGroup = g.node(values.NV[0]).parents.get("hasNetworkValue")[0];
		assert.equal((await g.SpinalGraphService.getNodeAsync(nvGroup)).childrenIds.length, notListed.size ? 0 : VALUES);
		const items = await DeviceHelper.generateItemFromBOG(itemList, BOG);
		assert.deepEqual(
			items.map((i) => [i.name, i.itemType]),
			[
				["FC_1", "Fan Coil"],
				["L_2", "Lamp"],
			],
		);
		const fc = items[0].nodeId;
		const [inputs] = g.childrenOf(fc, "hasInputs");
		const [outputs] = g.childrenOf(fc, "hasOutputs");
		assert.deepEqual(g.childrenOf(inputs, "hasInput"), [values.NV[1]]);
		assert.deepEqual(g.childrenOf(outputs, "hasOutput"), [values.AV[0], values.AV[1], values.AV[2], values.BV[4], values.MSV[6], values.MSV[7]]);
		const [supervision] = g.childrenOf(fc, "hasSupervisionNode");
		for (const rel of ["hasMeasures", "hasAlarms", "hasCommands"]) assert.equal(g.childrenOf(supervision, rel).length, 1);
		// the 4 reads asked the hub only when the relations are not listed
		assert.equal(g.calls.async, notListed.size ? 4 : 0);
	});

	test(`itemDetailOutput lists the values and analog outputs (${label})`, async () => {
		const g = makeGraph(notListed);
		const DeviceHelper = loadDeviceHelper(g.SpinalGraphService);
		DeviceHelper.getAttributeByLabelAndCategory = async (id) => g.node(id).info.IDX;
		const { itemList } = buildProfile(g);
		const item = g.add({ name: "item", type: "item" });
		g.link(itemList, item, "hasItem");
		const out = await DeviceHelper.itemDetailOutput(await g.SpinalGraphService.getNodeAsync(item));
		const expected = [];
		for (const prefix of ["AV", "BV", "MSV", "AO"])
			for (let i = 0; i < VALUES; i++) expected.push({ title: `${prefix}_${i + 1}`, name: `${prefix}${i}`, idx: i });
		assert.deepEqual(out, expected);
	});
}
