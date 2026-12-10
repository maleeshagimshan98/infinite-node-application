# Sub-documents (illustrative)

Use a sub-document when a property is another domain model or another class instance (§5.9). Nothing in the
repository uses sub-documents yet. The `Order` → `OrderItem` example below shows the shape that §5.10, §6.10 and
§6.11 describe. The code is trimmed to one field per class, and it type-checks against the real `BaseMapper`,
`BaseSubDocumentMapper` and `DomainEntity` under the project's `tsconfig.json`.

## Schemas (§6.10)

- Both interfaces are named `INew…Schema` (§12.4).
- Only the root interface has `__v`.
- Only the root file calls `model()`.

```typescript
// mongoose/order/order-item.model.ts (sub-document): the interface and the Schema, no model()
export interface INewOrderItemSchema {
  _id?: Types.ObjectId;
  sku: string;
}
export const OrderItemSchema = new Schema<INewOrderItemSchema>({ sku: { type: String, required: true } });

// mongoose/order/order.model.ts (root)
export interface INewOrderSchema {
  _id?: Types.ObjectId;
  __v?: number;
  customer_email: string;
  items?: Map<string, INewOrderItemSchema>;
}
export const OrderSchema = new Schema<INewOrderSchema>(
  { customer_email: { type: String, required: true }, items: { type: Map, of: OrderItemSchema } },
  { timestamps: true },
);
export const OrderModel = model<INewOrderSchema>('Order', OrderSchema);
```

## Mappers (§6.11)

- The child mapper returns constructor-interface data (`INewOrderItem`), and maps `_id` only when it is present.
- The root mapper holds the child mapper as a `private readonly` field.
- The root mapper maps its own `id` and `version` property like any other root mapper (§6.2).

```typescript
export class OrderItemMapper extends BaseSubDocumentMapper<INewOrderItemSchema, INewOrderItem, NewOrderItem> {
  toDomain(data: INewOrderItemSchema): INewOrderItem {
    return { ...(data._id && { id: data._id.toString() }), sku: data.sku };
  }
  toPersistence(data: NewOrderItem): INewOrderItemSchema {
    return { ...(data.id && { _id: new Types.ObjectId(data.id) }), sku: data.sku };
  }
}

export class OrderMapper extends BaseMapper<INewOrderSchema, Order, NewOrder> {
  private readonly itemMapper = new OrderItemMapper();

  toDomain(data: INewOrderSchema & { _id: Types.ObjectId }): Order {
    const items: Record<string, INewOrderItem> = data.items
      ? Object.fromEntries(Array.from(data.items.entries()).map(([key, item]) => [key, this.itemMapper.toDomain(item)]))
      : {};
    return new Order({
      id: data._id.toString(),
      version: this.toVersion(data.__v, data._id),
      customer_email: data.customer_email,
      items,
    });
  }

  toPersistence(data: NewOrder): INewOrderSchema {
    const items = new Map(Object.entries(data.items).map(([key, item]) => [key, this.itemMapper.toPersistence(item)]));
    const base = { customer_email: data.customer_email, items };
    return !data.id ? base : { ...base, _id: new Types.ObjectId(data.id) };
  }
}
```

## The parent model builds the children (§5.10)

`INewOrder.items` is `Record<string, INewOrderItem>`, and `NewOrder` stores `Record<string, NewOrderItem>`. The
parent's constructor turns each entry into a child instance:

```typescript
this._items = data.items
  ? Object.fromEntries(Object.entries(data.items).map(([key, item]) => [key, new NewOrderItem(item)]))
  : {};
```

## Checklist

```
☐ 1  The class-typed property is a sub-document; plain data stays a plain field. If unclear, ask (§5.9)
☐ 2  The child schema file exports INew{Child}Schema and its Schema, with no model() and no __v (§6.10)
☐ 3  The parent schema embeds it: { type: Map, of: {Child}Schema }, or an array of it (§6.10)
☐ 4  The child mapper extends BaseSubDocumentMapper<INew{Child}Schema, INew{Child}, New{Child}> and maps _id only
     when it is present (§6.11)
☐ 5  The parent mapper holds the child mapper as a private readonly field (§6.11)
☐ 6  The parent model's constructor builds the child instances (§5.10)
```
