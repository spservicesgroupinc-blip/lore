
import React, { useEffect, useState } from 'react';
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
    <>
      <p className="lore-model-intro">Estimated costs and usage tracked by Lore on this device.</p>
      <dl className="lore-model-usage">
        <div><dt>This session</dt><dd>{formatCost(costs.sessionCost)}</dd></div>
        <div><dt>Total tracked cost</dt><dd>{formatCost(costs.totalCost)}</dd></div>
        <div><dt>Tokens tracked</dt><dd>{formatTokens(costs.totalTokens)}</dd></div>
      </dl>
    </>
  );
};
