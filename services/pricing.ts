import { getPresetById } from './models';

export interface UsageRecord {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  timestamp: number;
  type: 'text' | 'image' | 'audio' | 'search';
}

export interface CostSummary {
  totalCost: number;
  sessionCost: number;
  totalTokens: number;
}

const STORAGE_KEY = 'lore_cost_history';

export const PricingService = {
  sessionCost: 0,
  listeners: new Set<(summary: CostSummary) => void>(),

  getHistory(): { totalCost: number; totalTokens: number } {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored ? JSON.parse(stored) : { totalCost: 0, totalTokens: 0 };
    } catch {
      return { totalCost: 0, totalTokens: 0 };
    }
  },

  updateStorage(cost: number, tokens: number) {
    const history = this.getHistory();
    history.totalCost += cost;
    history.totalTokens += tokens;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
    return history;
  },

  trackUsage(
    model: string,
    inputCount: number,
    outputCount: number,
    exactCost?: number
  ) {
    let cost = 0;

    if (typeof exactCost === 'number' && Number.isFinite(exactCost) && exactCost >= 0) {
      cost = exactCost;
    } else {
      const preset = getPresetById(model);
      if (preset) {
        const rate = preset.pricing;
        if (rate.type === 'token') {
          cost =
            (inputCount / 1_000_000) * rate.input +
            (outputCount / 1_000_000) * rate.output;
        } else if (rate.type === 'image') {
          cost = inputCount * rate.input;
        } else if (rate.type === 'char') {
          cost = (inputCount / 1_000_000) * rate.input;
        }
      }
    }

    this.sessionCost += cost;
    const history = this.updateStorage(cost, inputCount + outputCount);

    this.notify({
      sessionCost: this.sessionCost,
      totalCost: history.totalCost,
      totalTokens: history.totalTokens,
    });

    console.log(
      `[Cost] Model: ${model} | In: ${inputCount} | Out: ${outputCount} | Cost: $${cost.toFixed(5)}`
    );
  },

  subscribe(callback: (summary: CostSummary) => void) {
    this.listeners.add(callback);
    const history = this.getHistory();
    callback({
      sessionCost: this.sessionCost,
      totalCost: history.totalCost,
      totalTokens: history.totalTokens,
    });
    return () => this.listeners.delete(callback);
  },

  notify(summary: CostSummary) {
    this.listeners.forEach((cb) => cb(summary));
  },
};
