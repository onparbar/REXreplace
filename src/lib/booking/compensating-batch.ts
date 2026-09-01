export class CompensatingBatchRollbackError extends Error {
  readonly originalError: unknown;
  readonly rollbackErrors: unknown[];

  constructor(originalError: unknown, rollbackErrors: unknown[]) {
    super(
      `Batch creation failed and ${rollbackErrors.length} created block${
        rollbackErrors.length === 1 ? " could" : "s could"
      } not be removed`,
    );
    this.name = "CompensatingBatchRollbackError";
    this.originalError = originalError;
    this.rollbackErrors = rollbackErrors;
  }
}

export async function runCompensatingBatch<TItem, TResult>(
  items: TItem[],
  create: (item: TItem, index: number) => Promise<TResult>,
  rollback: (
    result: TResult,
    item: TItem,
    index: number,
  ) => Promise<void>,
): Promise<TResult[]> {
  const created: Array<{ item: TItem; result: TResult; index: number }> = [];

  try {
    for (const [index, item] of items.entries()) {
      const result = await create(item, index);
      created.push({ item, result, index });
    }
    return created.map(({ result }) => result);
  } catch (originalError) {
    const rollbackErrors: unknown[] = [];
    for (const entry of created.reverse()) {
      try {
        await rollback(entry.result, entry.item, entry.index);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }

    if (rollbackErrors.length > 0) {
      throw new CompensatingBatchRollbackError(
        originalError,
        rollbackErrors,
      );
    }
    throw originalError;
  }
}
