# Workshop cluster sizing

*Available since Babylon `v0.44.24` and later.*

When you set up a workshop, you can use a set of parameters to define the size
of a cluster.

It's an **opt-in** set of settings, which means that a host that doesn't specify
these settings will use the static `worker_instance_count` and `max_placements`
settings.

Plus, you need to make sure to define the `worker_instance_count` in the
catalog's parameters so that the workshop-manager can modify it according to
the settings you specify.

## Where to set it

On the host item in two places:

* `__meta__.sandbox_host` for the sizing settings.
* `__meta__.catalog.parameters` so that the workshop manager can override it
if needed.

## `worker_sizing` in `__meta__.sandbox_host`

When the `worker_sizing` settings are specified, for which all the parameters
are required, a couple of values are recomputed:

* A new `max_placements` value.
* A new `worker_instance_count` value defining the number of worker nodes per
cluster.

The formulas used are:

* **For placements:** `min(seat_count + 2, max_placements)`. The +2 is the
defined buffer for retries in case a placement is in a failing state.
* **For `worker_instance_count`:** `clamp(ceil(min(seat_count, max_placements) / placements_per_worker), min_workers, max_workers)`

### Examples

The examples below assume the following `sandbox_host` definition:

```yaml
__meta__:
  sandbox_host:
    max_placements: 20
    worker_sizing:
      placements_per_worker: 2  # tenants one worker carries
      min_workers: 2            # smallest cluster
      max_workers: 10           # enough for max_placements
```

#### 9-seat count request

**For placements:**
1. `max_placements = min(9 + 2, 20)`
2. `max_placements = min(11, 20)`
3. `max_placements = 11`

**For `worker_instance_count`:**
1. `worker_instance_count` = `clamp(ceil(min(9, 20) / 2), 2, 10)`
2. `worker_instance_count` = `clamp(ceil(9 / 2), 2, 10)`
3. `worker_instance_count` = `clamp(ceil(4.5), 2, 10)`
4. `worker_instance_count` = `clamp(5, 2, 10)`
5. `worker_instance_count` = 5

#### 25-seat count request

Here, another calculation comes into play, which is the number of clusters to
be provisioned. That is calculated with `ceil(seat_count / maximum_seats)`,
and with that formula we can see that two clusters would get provisioned.

**For placements:**
1. `max_placements = min(25 + 2, 20)`
2. `max_placements = min(27, 20)`
3. `max_placements = 20`

Both clusters will be provisioned for 20 seats, even though probably one of
them will hold less active placements.

**For `worker_instance_count`:**
1. `worker_instance_count` = `clamp(ceil(min(25, 20) / 2), 2, 10)`
2. `worker_instance_count` = `clamp(ceil(20 / 2), 2, 10)`
3. `worker_instance_count` = `clamp(ceil(10), 2, 10)`
4. `worker_instance_count` = `clamp(10, 2, 10)`
5. `worker_instance_count` = 10

## `worker_instance_count` in `__meta__.catalog.parameters`

For regular orders, the `worker_instance_count` is used as-is. But since we
now can finely tune the size of the clusters with the settings described
above, we need to define an overrideable parameter that the workshop-manager
might modify by following what you specified.

As an example:

```yaml
# static default, unchanged
worker_instance_count: 12
__meta__:
  catalog:
    parameters:
      - name: worker_instance_count
        description: >-
          Worker count injected for a workshop order.
          Direct orders omit it and keep the static worker_instance_count.
        formHideCondition: true == true
        required: false
        openAPIV3Schema:
          type: integer
          minimum: 1
```

As you can see, we are hiding this field from the form, and we are naming it
exactly the same way the workshop manager expects so that it can be replaced
with whatever value gets computed. From the examples above, the value would
be 5 for the first example, and 10 for the second one.

**Note:** if you forget to add this catalog parameter for a workshop order,
the placements will still be modified, but the `worker_instance_count` will be
whatever statically was defined.
