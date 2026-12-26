import { Inbox, Users, UserRound, Package, Layers, Palette, Wallet, Receipt, ShoppingBag, ClipboardList, Factory, CircleCheck, Clock3, Calculator } from 'lucide-react'

const iconos = { '📭': Inbox, '👥': Users, '🧑‍🤝‍🧑': Users, '👷': UserRound, '📦': Package, '🧱': Layers,
  '🎨': Palette, '💵': Wallet, '💰': Wallet, '🧾': Receipt, '🛒': ShoppingBag, '📝': ClipboardList,
  '📋': ClipboardList, '🏭': Factory, '✓': CircleCheck, '🎉': CircleCheck, '🕑': Clock3, '💲': Calculator }
// Estado vacío reutilizable: un icono grande y un mensaje, para cuando una lista
// o sección no tiene datos todavía. Reemplaza los <p className="muted">No hay…</p>.
export default function Vacio({ icono = '📭', titulo, children }) {
  const Icon = typeof icono === 'string' ? iconos[icono] || Inbox : null
  return (
    <div className="vacio">
      <span className="vacio-icono" aria-hidden="true">{Icon ? <Icon size={29} strokeWidth={1.6} /> : icono}</span>
      {titulo && <p className="vacio-titulo">{titulo}</p>}
      {children && <p className="vacio-sub">{children}</p>}
    </div>
  )
}
