/**
 * Per-world shard assignment.
 *
 * A gateway serves exactly one shard of worlds. The hash is stable (`fnv1a`)
 * so every process computes the same owner for a world, and adding a shard
 * changes ownership only for the worlds the modulo moves.
 */
export function shardForWorld(worldId: string, shards: number): number {
  if (shards <= 1) return 0;
  let hash = 0x811c9dc5;
  for (let i = 0; i < worldId.length; i++) {
    hash ^= worldId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % shards;
}
