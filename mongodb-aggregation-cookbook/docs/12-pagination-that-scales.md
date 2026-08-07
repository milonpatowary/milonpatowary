# Pagination that does not get slower

`12-pagination-that-scales` · **intermediate** · `pagination` `performance` `indexes`

> Generated from `recipes/12-pagination-that-scales.js`. Edit that file, then run `npm run docs`.

`$skip` reads and discards every document it skips. Page 1 is instant, page 500
reads 10,000 documents to return 20, and nobody notices until a customer with a
lot of data complains.

Keyset pagination — "give me the next 20 **after this point**" — is a range query.
The index seeks straight to the position, so page 500 costs exactly what page 1
costs.

It has a second, less obvious advantage: it does not skip or duplicate rows when
the underlying data changes between pages, which offset pagination silently does.

## Run it

```sh
npm start 12-pagination-that-scales
```

## The pipeline

```js
db.orders.aggregate(
[
  {
    $match: {
      status: "paid",
      $or: [
        {
          placedAt: {
            $gt: ISODate("2025-01-04T12:00:00.000Z")
          }
        },
        {
          placedAt: ISODate("2025-01-04T12:00:00.000Z"),
          _id: {
            $gt: "o00042"
          }
        }
      ]
    }
  },
  {
    $sort: {
      placedAt: 1,
      _id: 1
    }
  },
  {
    $limit: 20
  },
  {
    $project: {
      _id: 1,
      placedAt: 1,
      totalCents: 1,
      channel: 1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$match` | The $or expresses "after (placedAt, _id)" as a range the index can seek to. No documents before the cursor are read at all. |
| `$sort` | Same key order as the index, so the sort is free — the index already returns rows in this order. |
| `$limit` | With a sorted index scan the server stops after 20 rows rather than sorting the whole match. |

## Sample output

20 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    _id: "o01064",
    channel: "web",
    placedAt: ISODate("2025-01-04T14:37:02.000Z"),
    totalCents: 47600
  },
  {
    _id: "o00258",
    channel: "web",
    placedAt: ISODate("2025-01-04T17:16:02.000Z"),
    totalCents: 47600
  },
  {
    _id: "o01877",
    channel: "mobile",
    placedAt: ISODate("2025-01-04T20:13:58.000Z"),
    totalCents: 13900
  },
  {
    _id: "o00414",
    channel: "api",
    placedAt: ISODate("2025-01-04T21:13:23.000Z"),
    totalCents: 41400
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1,"placedAt":1,"_id":1})
```

Equality on `status`, then the sort key, then the tiebreak — matching the
`$match` and `$sort` exactly.

Get this index right and the pipeline is a seek plus a 20-row scan, at any depth.
Get it wrong and it silently falls back to sorting the full match set, which
looks fine in development and falls over in production.

## Anti-pattern: $skip and $limit

```js
[
  { $match: { status: "paid" } },
  { $sort:  { placedAt: 1 } },
  { $skip:  9980 },              // reads and throws away 9,980 documents
  { $limit: 20 }
]
```

Two distinct problems.

**It gets slower with depth.** `$skip` has no way to jump ahead; the server walks
the index and discards. Cost grows linearly with the page number, so the users
who paginate deepest — the ones with the most data — get the worst experience.

**It skips and duplicates rows.** Between fetching page 1 and page 2, a new order
arrives and shifts everything down by one. The row that was last on page 1 is now
first on page 2, and the user sees it twice. Delete a row instead, and one row is
never shown at all. Offset pagination over changing data is not consistent, and
no amount of tuning fixes that.

**When `$skip` is still right:** jumping to an arbitrary page number ("go to page
7") is something keyset pagination genuinely cannot do. If the UI needs numbered
pages, `$skip` is the tool — just bound how deep it can go.

Note also the missing `_id` tiebreak in the `$sort` above. Without a total
ordering, two orders sharing a `placedAt` can come back in either order, so even
the pages you do get are not stable.

## See also

- [16-reading-explain](./16-reading-explain.md)
- [08-one-round-trip-dashboard](./08-one-round-trip-dashboard.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
