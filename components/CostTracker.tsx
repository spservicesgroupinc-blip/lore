
import React, { useEffect, useState } from 'react';
import { Coins } from 'lucide-react';
import { PricingService, CostSummary } from '../services/pricing';

export const CostTracker: React.FC = () => {
  const [costs, setCosts] = useState<CostSummary>({ sessionCost: 0, totalCost: 0, totalTokens: 0 });

  useEffect(() => {
    const unsubscribe = PricingService.subscribe((summary) => {
      setCosts({ ...summary });
    });
    return unsubscribe;
  }, []);

  const formatCost = (cost: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 4
    }).format(cost);
  };

  const formatTokens = (num: number) => {
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
    return num.toString();
  };

  return (
    <details className="lore-model-usage">
      <summary><Coins size={17} aria-hidden="true" /> AI usage and cost</summary>
      <dl>
        <div><dt>Session</dt><dd>{formatCost(costs.sessionCost)}</dd></div>
        <div><dt>Total</dt><dd>{formatCost(costs.totalCost)}</dd></div>
        <div><dt>Tokens</dt><dd>{formatTokens(costs.totalTokens)}</dd></div>
      </dl>
    </details>
  );
};
