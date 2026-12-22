import type { StandardRPCJsonSerializerOptions } from '@orpc/client/standard';

type CustomSerializers = NonNullable<StandardRPCJsonSerializerOptions['customJsonSerializers']>;

function isCustomObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto !== null && proto !== Object.prototype;
}

/**
 * Kysely's UpdateResult, DeleteResult, and InsertResult are class instances holding BigInt fields.
 * oRPC's default JSON serializer only walks plain objects, so without these serializers returning
 * a Kysely result from an RPC handler fails in JSON.stringify with "Do not know how to serialize a BigInt".
 * Duck-typed so the browser client bundle never pulls in `kysely`.
 */
export const customJsonSerializers: CustomSerializers = [
	{
		type: 21,
		condition: (value) => isCustomObject(value) && typeof value.numUpdatedRows === 'bigint',
		serialize: (value: { numUpdatedRows: bigint; numChangedRows?: bigint }) => ({
			numUpdatedRows: value.numUpdatedRows.toString(),
			...(value.numChangedRows !== undefined
				? { numChangedRows: value.numChangedRows.toString() }
				: {})
		}),
		deserialize: (data: { numUpdatedRows: string; numChangedRows?: string }) => ({
			numUpdatedRows: BigInt(data.numUpdatedRows),
			...(data.numChangedRows !== undefined ? { numChangedRows: BigInt(data.numChangedRows) } : {})
		})
	},
	{
		type: 22,
		condition: (value) => isCustomObject(value) && typeof value.numDeletedRows === 'bigint',
		serialize: (value: { numDeletedRows: bigint }) => ({
			numDeletedRows: value.numDeletedRows.toString()
		}),
		deserialize: (data: { numDeletedRows: string }) => ({
			numDeletedRows: BigInt(data.numDeletedRows)
		})
	},
	{
		type: 23,
		condition: (value) =>
			isCustomObject(value) &&
			(typeof value.insertId === 'bigint' || typeof value.numInsertedOrUpdatedRows === 'bigint'),
		serialize: (value: { insertId?: bigint; numInsertedOrUpdatedRows?: bigint }) => ({
			...(value.insertId !== undefined ? { insertId: value.insertId.toString() } : {}),
			...(value.numInsertedOrUpdatedRows !== undefined
				? { numInsertedOrUpdatedRows: value.numInsertedOrUpdatedRows.toString() }
				: {})
		}),
		deserialize: (data: { insertId?: string; numInsertedOrUpdatedRows?: string }) => ({
			...(data.insertId !== undefined ? { insertId: BigInt(data.insertId) } : {}),
			...(data.numInsertedOrUpdatedRows !== undefined
				? { numInsertedOrUpdatedRows: BigInt(data.numInsertedOrUpdatedRows) }
				: {})
		})
	}
];
