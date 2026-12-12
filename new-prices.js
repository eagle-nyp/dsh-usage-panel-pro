const source = '/api/pricing';

function number(value) {
  if (typeof value === 'string' && /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))
    value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function times(a, b) {
  return a == null || b == null ? null : number(a * b);
}

// Restricted subset of New API billing expressions. Consume the entire expression;
// a request rule or unsupported branch must not silently produce a cheaper quote.
function tiers(expr) {
  if (typeof expr !== 'string' || expr.length > 16384) return null;
  let rest = expr.trim().replace(/^v1:\s*/, '');
  const rows = [];
  function take(pattern) {
    const match = pattern.exec(rest);
    if (match) rest = rest.slice(match[0].length).trimStart();
    return match;
  }
  function parse(min, max, depth) {
    if (depth > 64) return false;
    const condition = take(/^len\s*([<>]=?)\s*(\d+)\s*\?/);
    if (condition) {
      const [, op, n] = condition;
      const cut = Number(n) + (op === '<=' || op === '>' ? 1 : 0);
      if (!Number.isSafeInteger(cut)) return false;
      const low = () => parse(min, Math.min(max, cut - 1), depth + 1);
      const high = () => parse(Math.max(min, cut), max, depth + 1);
      const less = op.startsWith('<');
      return (less ? low() : high()) && take(/^:/) && (less ? high() : low());
    }
    if (take(/^\(/)) return parse(min, max, depth + 1) && take(/^\)/);
    const tier = take(/^tier\s*\(\s*(?:"[^"\\]*"|'[^'\\]*')\s*,/);
    const rates = new Map();
    do {
      const term = take(/^(p|c|cr|cc|cc1h|cc12h)\s*\*\s*(\d+(?:\.\d+)?|\.\d+)/);
      if (!term || rates.has(term[1]) || number(term[2]) === null) return false;
      rates.set(term[1], number(term[2]));
    } while (take(/^\+/));
    if (tier && !take(/^\)/)) return false;
    if (!rates.has('p') && !rates.has('c')) return false;
    if (min <= max)
      rows.push({
        min,
        max: max === Infinity ? null : max,
        input: rates.get('p'),
        output: rates.get('c'),
        read: rates.get('cr'),
        write: rates.get('cc'),
        note: rates.has('cc1h') || rates.has('cc12h') ? '表达式；写入只列普通缓存，不含长时缓存' : '表达式',
      });
    return true;
  }
  return parse(0, Infinity, 0) && !rest ? rows.sort((a, b) => a.min - b.min) : null;
}

function prices(item) {
  if (item.billing_plugin_variants?.length && !item.ordinary_pricing)
    return [{ note: '任务插件定价，无法折算' }];
  if (item.billing_mode === 'tiered_expr' || item.billing_expr) {
    return tiers(item.billing_expr) ?? [{ note: '无法确定表达式单价' }];
  }
  if (item.billing_mode && item.billing_mode !== 'ratio') return [{ note: '未知计费模式' }];
  const type = number(item.quota_type);
  if (type !== 0) return [{ note: type === 1 ? '按次计费，不折算 Token' : '计费类型未知' }];
  // New API ratio mode: 500,000 quota per nominal USD. Expression coefficients
  // above are already USD per million; neither mode includes the group ratio yet.
  const input = times(number(item.model_ratio), 2);
  return [
    {
      input,
      output: times(input, number(item.completion_ratio)),
      read: times(input, number(item.cache_ratio)),
      write: times(input, number(item.create_cache_ratio)),
      note: input === null ? '缺少模型倍率' : '',
    },
  ];
}

export async function newPrices(get) {
  const body = await get(source, true);
  if (body?.success === false || !Array.isArray(body?.data))
    throw new Error('New API 定价接口未返回有效价格列表');
  const ratios = body.group_ratio ?? {};
  const usable = body.usable_group;
  const available = Object.keys(usable ?? ratios);
  const rows = [];
  for (const item of body.data) {
    if (typeof item?.model_name !== 'string' || !item.model_name.trim()) continue;
    const enabled = Array.isArray(item.enable_groups) ? item.enable_groups : [];
    const groups = enabled.includes('all') ? available : enabled;
    const bands = prices(item);
    for (const group of new Set(groups)) {
      if (typeof group !== 'string' || !group || (usable != null && !Object.hasOwn(usable, group))) continue;
      // GetPricing already replaces public ratios with account-specific ones.
      const ratio = number(ratios[group]);
      for (const band of bands) {
        if (rows.length >= 30000) throw new Error('目录过大');
        rows.push({
          model: item.model_name,
          group,
          ratio,
          unit: 'USD',
          source,
          input: times(band.input, ratio),
          output: times(band.output, ratio),
          read: times(band.read, ratio),
          write: times(band.write, ratio),
          min: band.min ?? null,
          max: band.max ?? null,
          note: [band.note, ratio === null && '缺少分组倍率'].filter(Boolean).join('；'),
        });
      }
    }
  }
  return rows;
}
