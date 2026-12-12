// Wei-Shaw/sub2api: frontend/src/api/{modelPlaza,channels,groups}.ts
// and frontend/src/utils/pricing.ts. Only `pricing` is a site quote;
// `official_pricing` is a reference, not a fallback.
const PLAZA = '/api/v1/model-plaza';
const CHANNELS = '/api/v1/channels/available';
const RATES = '/api/v1/groups/rates';
const list = (value) => (Array.isArray(value) ? value : []);
const valid = (value) => Number.isFinite(value) && value >= 0;

async function data(get, path) {
  // The caller owns account selection and sends anonymous requests for URL-only sites.
  const json = await get(path, true);
  if (!json || (json.code != null && json.code !== 0) || json.success === false) return null;
  return Object.hasOwn(json, 'data') ? json.data : json;
}

function perMillion(base, tier, name, ratio) {
  const absolute = tier?.[`${name}_price`];
  const price = absolute ?? base[`${name}_price`];
  const multiplier = absolute == null ? (tier?.[`${name}_multiplier`] ?? 1) : 1;
  if (!valid(price) || !valid(multiplier) || !valid(ratio)) return null;
  const result = price * 1e6 * multiplier * ratio;
  return valid(result) ? result : null;
}

// service/channel.go: (min_tokens, max_tokens], uncovered lengths use base prices.
function bands(pricing, group) {
  if (group.long_context_pricing_enabled === false || pricing.intervals == null) return [{}];
  if (!Array.isArray(pricing.intervals)) return null;
  if (!pricing.intervals.length) return [{}];
  const rows = [];
  let next = 1;
  for (const tier of [...pricing.intervals].sort((a, b) => a?.min_tokens - b?.min_tokens)) {
    const min = tier?.min_tokens + 1;
    const max = tier?.max_tokens ?? null;
    if (
      !Number.isSafeInteger(tier?.min_tokens) ||
      !Number.isSafeInteger(min) ||
      min < next ||
      (max !== null && (!Number.isSafeInteger(max) || max < min))
    )
      return null;
    if (min > next) rows.push({ min: next, max: min - 1 });
    rows.push({ min, max, tier });
    next = max === null ? Infinity : max + 1;
  }
  if (next !== Infinity) rows.push({ min: next, max: null });
  return rows;
}

function append(rows, source, group, models, rate, rateUnavailable = false) {
  if (typeof group?.name !== 'string' || !group.name.trim()) return;
  const ratio = valid(rate) ? rate : null;
  for (const model of list(models)) {
    if (typeof model?.name !== 'string' || !model.name.trim()) continue;
    const p = model.pricing;
    const notes = [];
    if (group.subscription_type === 'subscription') notes.push('订阅组，非现金扣款价');
    if (group.peak_rate_enabled || model.time_pricing?.periods?.length) notes.push('标准时段，不含分时倍率');
    if (Object.keys(p?.reasoning_effort_multipliers ?? {}).length) notes.push('未计推理强度倍率');
    if (ratio === null) notes.push('分组倍率未知');
    if (rateUnavailable) notes.push('未核实专属倍率，按分组默认倍率');
    if (source === CHANNELS) notes.push('渠道配置参考价');
    const token = p?.billing_mode === 'token' || p?.billing_mode === '';
    const ranges = token ? bands(p, group) : null;
    if (!token) notes.push(p?.billing_mode ? '非 Token 计费' : '缺少 Token 定价');
    else if (!ranges) notes.push('价格区间无效');
    for (const { tier, ...bounds } of ranges ?? [{}]) {
      const marginal = model.long_context_basis === 'marginal' && bounds.min > 1;
      const price = (key) => (ranges && !marginal ? perMillion(p, tier, key, ratio) : null);
      if (rows.length >= 30000) throw new Error('目录过大');
      rows.push({
        model: model.name.trim(),
        group: group.name.trim(),
        input: price('input'),
        output: price('output'),
        read: price('cache_read'),
        write: price('cache_write'),
        ...bounds,
        ratio,
        unit: 'USD',
        source,
        note: [...notes, marginal && '仅超额部分加价，无固定整单单价'].filter(Boolean).join('；'),
      });
    }
  }
}

export async function subPrices(get) {
  const rows = [];
  // The plaza may be disabled (404). Its group rates already include any user override.
  const plaza = await data(get, PLAZA).catch(() => null);
  for (const group of list(plaza?.groups)) {
    append(rows, PLAZA, group, group?.models, group?.user_rate_multiplier ?? group?.rate_multiplier);
  }
  if (rows.length) return rows;
  const channels = list(await data(get, CHANNELS));
  if (!channels.length) return rows;
  const rates = await data(get, RATES).catch(() => null);
  for (const channel of channels) {
    for (const platform of list(channel?.platforms)) {
      for (const group of list(platform?.groups)) {
        const rate = rates?.[group?.id] ?? group?.rate_multiplier;
        append(rows, CHANNELS, group, platform?.supported_models, rate, rates == null);
      }
    }
  }
  return rows;
}
