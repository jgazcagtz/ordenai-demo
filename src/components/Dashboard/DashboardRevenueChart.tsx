import {
    Area,
    AreaChart,
    CartesianGrid,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { formatMinorCurrency } from '../../utils/currency';

interface RevenuePoint {
    name: string;
    valueMinor: number;
}

const EMPTY_WEEK: RevenuePoint[] = [
    { name: 'Mon', valueMinor: 0 },
    { name: 'Tue', valueMinor: 0 },
    { name: 'Wed', valueMinor: 0 },
    { name: 'Thu', valueMinor: 0 },
    { name: 'Fri', valueMinor: 0 },
    { name: 'Sat', valueMinor: 0 },
    { name: 'Sun', valueMinor: 0 },
];

export default function DashboardRevenueChart({
    data,
    currency,
    locale,
}: {
    data: RevenuePoint[];
    currency: string;
    locale: string;
}) {
    const formatMoney = (value: number) =>
        formatMinorCurrency(value, currency, locale);

    return (
        <div
            className="size-full"
            role="img"
            aria-label="Seven-day revenue chart"
        >
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <AreaChart data={data.length > 0 ? data : EMPTY_WEEK}>
                    <defs>
                        <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="var(--orange-500)" stopOpacity={0.4} />
                            <stop offset="95%" stopColor="var(--orange-500)" stopOpacity={0} />
                        </linearGradient>
                    </defs>
                    <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--border-color)"
                        opacity={0.4}
                    />
                    <XAxis
                        dataKey="name"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
                        dy={10}
                    />
                    <YAxis
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
                        dx={-10}
                        tickFormatter={(value) => formatMoney(Number(value))}
                    />
                    <Tooltip
                        contentStyle={{
                            backgroundColor: 'var(--card-bg)',
                            borderColor: 'var(--border-color)',
                            borderRadius: '0.75rem',
                            color: 'var(--text-primary)',
                            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
                        }}
                        itemStyle={{
                            color: 'var(--orange-500)',
                            fontWeight: 'bold',
                        }}
                        cursor={{
                            stroke: 'var(--border-color)',
                            strokeWidth: 1,
                            strokeDasharray: '4 4',
                        }}
                        formatter={(value) => formatMoney(Number(value))}
                    />
                    <Area
                        type="monotone"
                        dataKey="valueMinor"
                        stroke="var(--orange-500)"
                        strokeWidth={3}
                        fillOpacity={1}
                        fill="url(#colorRevenue)"
                    />
                </AreaChart>
            </ResponsiveContainer>
        </div>
    );
}
