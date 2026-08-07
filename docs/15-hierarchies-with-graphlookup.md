# Walking a hierarchy in one query

`15-hierarchies-with-graphlookup` · **advanced** · `joins` `graphs`

> Generated from `recipes/15-hierarchies-with-graphlookup.js`. Edit that file, then run `npm run docs`.

Org charts, category trees, comment threads, referral chains — anything where a
document points at its parent. Reading one takes N queries in application code,
one per level, and you do not know N in advance.

`$graphLookup` walks the chain on the server. It follows the pointer recursively
until it runs out, tracking depth as it goes, and returns the whole ancestry as
an array.

## Run it

```sh
npm start 15-hierarchies-with-graphlookup
```

## The pipeline

```js
db.employees.aggregate(
[
  {
    $graphLookup: {
      from: "employees",
      startWith: "$managerId",
      connectFromField: "managerId",
      connectToField: "_id",
      as: "chain",
      depthField: "depth",
      maxDepth: 10
    }
  },
  {
    $set: {
      chain: {
        $sortArray: {
          input: "$chain",
          sortBy: {
            depth: 1
          }
        }
      }
    }
  },
  {
    $project: {
      _id: 1,
      name: 1,
      title: 1,
      depthFromTop: {
        $size: "$chain"
      },
      managerName: {
        $let: {
          vars: {
            direct: {
              $first: "$chain"
            }
          },
          in: "$$direct.name"
        }
      },
      chainToTop: {
        $map: {
          input: "$chain",
          as: "link",
          in: "$$link.name"
        }
      }
    }
  },
  {
    $sort: {
      depthFromTop: 1,
      _id: 1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$graphLookup.startWith` | The value to begin the walk from. Using $managerId (not $_id) means the result excludes the employee themselves. |
| `connectFromField / connectToField` | The edge: take the managerId of what you found, look for an _id that matches, repeat. |
| `depthField` | Adds a depth to each returned document — 0 for the direct manager, 1 for their manager, and so on. The array is otherwise unordered. |
| `maxDepth` | The safety bound. Data with a cycle will otherwise walk until it hits the memory limit. |
| `$sortArray` | Orders the chain from nearest to furthest so it reads as a path. |

## Sample output

12 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    _id: "e01",
    chainToTop: [],
    depthFromTop: 0,
    managerName: undefined,
    name: "Ada",
    title: "CEO"
  },
  {
    _id: "e02",
    chainToTop: [
      "Ada"
    ],
    depthFromTop: 1,
    managerName: "Ada",
    name: "Bo",
    title: "VP Engineering"
  },
  {
    _id: "e03",
    chainToTop: [
      "Ada"
    ],
    depthFromTop: 1,
    managerName: "Ada",
    name: "Cyd",
    title: "VP Sales"
  },
  {
    _id: "e04",
    chainToTop: [
      "Bo",
      "Ada"
    ],
    depthFromTop: 2,
    managerName: "Bo",
    name: "Dev",
    title: "Director, Platform"
  }
]
```

## Indexes

```js
db.employees.createIndex({"_id":1})
```

`connectToField` is what each recursive step looks up, so it is the field that
needs the index. Here it is `_id`, which is indexed automatically.

Point the walk at any other field — `parentSlug`, `threadId` — and you must
create that index yourself. `$graphLookup` performs one lookup **per node per
level**, so an unindexed `connectToField` turns a tree walk into a collection
scan per hop.

## Anti-pattern: Looping in the application

```js
let chain = [], current = employee
while (current.managerId) {
  current = await db.collection("employees").findOne({ _id: current.managerId })
  chain.push(current)
}
```

One round trip per level, per employee. For a twelve-person org chart it is
nothing; for a category tree rendered on every page load it is the reason the
page is slow.

It also has no cycle protection. `$graphLookup` has `maxDepth`; this loop has an
infinite loop, and the first time someone accidentally sets a record as its own
ancestor the process hangs.

**Where `$graphLookup` is not the answer:** if you mostly read whole ancestries
and rarely reorganise the tree, storing a materialised path on each document
(`ancestors: ["e01", "e02", "e04"]`) makes the read a single indexed lookup with
no recursion at all. `$graphLookup` is the right tool when the tree changes
often enough that maintaining those paths is the harder problem.

## See also

- [06-lookup-basics](./06-lookup-basics.md)
- [07-lookup-with-a-pipeline](./07-lookup-with-a-pipeline.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
