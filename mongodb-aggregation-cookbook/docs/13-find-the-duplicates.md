# Finding duplicates before you delete them

`13-find-the-duplicates` · **beginner** · `data-quality` `grouping`

> Generated from `recipes/13-find-the-duplicates.js`. Edit that file, then run `npm run docs`.

Every dataset that has ever been imported twice has duplicates. Before adding
the unique index that would have prevented them, you have to find them — and
decide which copy survives.

The pattern is `$group` by the thing that should have been unique, then keep
only the groups with more than one member.

The subtlety is in the key. `ada@example.com`, `ADA@example.com` and
`ada@example.com ` are the same person to everybody except a naive `$group`.

## Run it

```sh
npm start 13-find-the-duplicates
```

## The pipeline

```js
db.contacts.aggregate(
[
  {
    $set: {
      emailKey: {
        $toLower: {
          $trim: {
            input: "$email"
          }
        }
      }
    }
  },
  {
    $group: {
      _id: "$emailKey",
      count: {
        $sum: 1
      },
      docs: {
        $push: {
          _id: "$_id",
          name: "$name",
          importedAt: "$importedAt"
        }
      }
    }
  },
  {
    $match: {
      count: {
        $gt: 1
      }
    }
  },
  {
    $project: {
      _id: 0,
      emailKey: "$_id",
      count: 1,
      keep: {
        $first: {
          $sortArray: {
            input: "$docs",
            sortBy: {
              importedAt: 1,
              _id: 1
            }
          }
        }
      },
      remove: {
        $slice: [
          {
            $sortArray: {
              input: "$docs",
              sortBy: {
                importedAt: 1,
                _id: 1
              }
            }
          },
          1,
          {
            $size: "$docs"
          }
        ]
      }
    }
  },
  {
    $sort: {
      emailKey: 1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$set` | Normalises the key. Trim and lower-case, because that is what makes two rows "the same person". |
| `$group` | One group per normalised key, carrying just the fields needed to choose a survivor. |
| `$match` | Groups of one are not duplicates. |
| `$sortArray / $first / $slice` | Splits each group into the record to keep and the records to remove, by an explicit and deterministic policy. |

## Sample output

2 document(s). Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    count: 3,
    emailKey: "ada@example.com",
    keep: {
      _id: "k1",
      name: "Ada L",
      importedAt: ISODate("2025-01-01T00:00:00.000Z")
    },
    remove: [
      {
        _id: "k2",
        name: "Ada Lovelace",
        importedAt: ISODate("2025-01-02T00:00:00.000Z")
      },
      {
        _id: "k3",
        name: "A. Lovelace",
        importedAt: ISODate("2025-01-03T00:00:00.000Z")
      }
    ]
  },
  {
    count: 2,
    emailKey: "bo@example.com",
    keep: {
      _id: "k4",
      name: "Bo",
      importedAt: ISODate("2025-01-01T00:00:00.000Z")
    },
    remove: [
      {
        _id: "k5",
        name: "Bo P",
        importedAt: ISODate("2025-01-04T00:00:00.000Z")
      }
    ]
  }
]
```

## Indexes

```js
db.contacts.createIndex({"email":1})
```

Helps this scan a little. The index you actually want is the **unique** one you
add *after* cleaning up:

```js
db.contacts.createIndex(
  { email: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } }   // case-insensitive
)
```

Note that a case-insensitive collation handles the capitalisation but **not** the
trailing whitespace. If your data has both, store a normalised field and put the
unique index on that — then normalisation is enforced by the schema instead of
remembered by every writer.

## Anti-pattern: Deleting in the same breath as finding

```js
// pipeline ending in a write, run straight against production
{ $merge: { into: "contacts", whenMatched: "replace" } }
```

Deduplication is destructive and, unlike most queries, you cannot undo it by
running something else.

Do it in three steps, not one:

1. **Look.** Run the pipeline above and read the output. Check the survivors are
   the ones you would have picked by hand.
2. **Stage.** Write the ids to remove to a separate collection
   (`{ $out: "contacts_to_remove" }`) and inspect that.
3. **Delete**, from the staged list, after taking a backup you have restored at
   least once.

The specific trap in `$push: "$$ROOT"` deserves a mention too: it accumulates
every full document per group in memory, and a group that exceeds 100 MB fails
the pipeline. Push the fields you need to make the decision, nothing more.

## See also

- [01-top-n-per-group](./01-top-n-per-group.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
