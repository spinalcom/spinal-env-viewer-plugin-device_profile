/*
 * Copyright 2020 SpinalCom - www.spinalcom.com
 *
 * This file is part of SpinalCore.
 *
 * Please read all of the following terms and conditions
 * of the Free Software license Agreement ("Agreement")
 * carefully.
 *
 * This Agreement is a legally binding contract between
 * the Licensee (as defined below) and SpinalCom that
 * sets forth the terms and conditions that govern your
 * use of the Program. By installing and/or using the
 * Program, you agree to abide by all the terms and
 * conditions stated or referenced herein.
 *
 * If you do not agree to abide by these terms and
 * conditions, do not demonstrate your acceptance and do
 * not install or use the Program.
 * You should have received a copy of the license along
 * with this file. If not, see
 * <http://resources.spinalcom.com/licenses.pdf>.
 */

import { SpinalGraphService } from "spinal-env-viewer-graph-service";

/**
 * The info.id of every child of a node, on every line of spinal-model-graph. The synchronous getChildrenIds() answers
 * on a hub not converted, and with spinal-model-graph 4 on a converted hub when the node's relations are listed with
 * it (256 children or less, --graph-list-max of the hub); past that it throws SpinalGraphDataError
 * 'children-not-listed' and the ids of that relation are asked to the hub (getChildrenIdsAsync, nothing loaded).
 * @param {SpinalNode} node
 * @returns {Promise<string[]>}
 */
export async function childrenIdsOf(node) {
	try {
		return node.getChildrenIds();
	} catch (error) {
		if (!error || error.code !== "children-not-listed") throw error;
	}
	const ids = [];
	for (const name of node.getRelationNames()) {
		const relation = node._getRelation(name);
		if (!relation) continue;
		if (typeof relation.getChildrenIdsAsync === "function") ids.push(...(await relation.getChildrenIdsAsync()));
		else ids.push(...relation.getChildrenIds());
	}
	return ids;
}

/**
 * SpinalGraphService.getChildrenIds(nodeId) on every layout: the same answer for a node the graph service has
 * (registered) on a hub not converted, the ids asked to the hub past 256 children on a converted hub. A node the
 * service does not have gives what the service gives (undefined).
 * @param {string} nodeId
 * @returns {Promise<string[]>}
 */
export async function childrenIdsOfId(nodeId) {
	const node = SpinalGraphService.getRealNode(nodeId);
	if (!node) return SpinalGraphService.getChildrenIds(nodeId);
	return childrenIdsOf(node);
}

/**
 * The info.id of every child of the node of a node ref (getInfo, getChildren, getNodeAsync...), on every hub. To use
 * in place of ref.childrenIds: on a converted hub that one leaves out a relation of more than 256 children until the
 * program holds them all. A node the graph service no longer has is asked to the hub (getRealNodeAsync, graph service
 * 2.0); if it cannot be found, the ref's childrenIds as before.
 * @param {SpinalNodeRef} ref
 * @returns {Promise<string[]>}
 */
export async function childrenIdsOfRef(ref) {
	const id = ref.id && typeof ref.id.get === "function" ? ref.id.get() : ref.id;
	let node = SpinalGraphService.getRealNode(id);
	if (!node && typeof SpinalGraphService.getRealNodeAsync === "function") node = await SpinalGraphService.getRealNodeAsync(id);
	if (!node) return ref.childrenIds;
	return childrenIdsOf(node);
}
