import { Children, Fragment, cloneElement, isValidElement, useEffect, useId, useState } from 'react'
import { FocusTrap, Menu } from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { MoreHorizontal, X, FileText, Printer, MessageCircle, Pencil, Wallet, ClipboardList,
  Plus, Download, Upload, ChartColumn, ArrowRight, Ban, CircleCheck, Bell, Trash2, History } from 'lucide-react'
import './erpUI.css'

export function PageHeader({ title, section, description, actions }) {
  return <header className="erp-page-header module-heading"><div>{section && <span className="erp-eyebrow">{section}</span>}<h2>{title}</h2>{description && <p className="muted">{description}</p>}</div>{actions && <div className="module-heading-actions">{actions}</div>}</header>
}

const actionIcons = { pdf: FileText, print: Printer, message: MessageCircle, edit: Pencil, money: Wallet,
  list: ClipboardList, plus: Plus, download: Download, upload: Upload, chart: ChartColumn, next: ArrowRight,
  cancel: Ban, check: CircleCheck, bell: Bell, delete: Trash2, history: History }
export function ActionIcon({ name }) {
  const Icon = actionIcons[name] || FileText
  return <Icon size={15} strokeWidth={1.8} aria-hidden="true" style={{ flexShrink: 0, verticalAlign: 'middle' }} />
}

function flatten(children) {
  return Children.toArray(children).flatMap((child) => isValidElement(child) && child.type === Fragment ? flatten(child.props.children) : [child])
}
function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  return isValidElement(node) ? textOf(node.props.children) : ''
}
function labelControls(children, label) {
  return Children.map(children, (child) => {
    if (!isValidElement(child)) return child
    if (['input', 'select', 'textarea'].includes(child.type) && !child.props.id && !child.props['aria-label'] && !child.props['aria-labelledby']) {
      return cloneElement(child, { 'aria-label': label })
    }
    if (child.type === 'button' && child.props.title && !child.props['aria-label']) return cloneElement(child, { 'aria-label': child.props.title })
    if (child.type === 'label' || !child.props.children) return child
    return cloneElement(child, {}, labelControls(child.props.children, label))
  })
}

// Conserva los datos y eventos de la tabla; añade etiquetas para su vista móvil.
export function ResponsiveTable({ children, className = '', ...props }) {
  const sections = flatten(children)
  const head = sections.find((child) => isValidElement(child) && child.type === 'thead')
  const headRows = head ? flatten(head.props.children).filter(isValidElement) : []
  const cells = headRows[0] ? flatten(headRows[0].props.children).filter(isValidElement) : []
  const columns = cells.map((cell) => textOf(cell.props.children).trim())
  const simple = headRows.length === 1 && cells.every((cell) => !cell.props.colSpan || cell.props.colSpan === 1)
  let rowIndex = 0
  const decorateRows = (nodes) => Children.map(nodes, (row) => {
    if (!isValidElement(row)) return row
    if (row.type === Fragment) return cloneElement(row, {}, decorateRows(row.props.children))
    if (row.type !== 'tr') return row
    const number = ++rowIndex
    let column = 0
    const nextCells = Children.map(row.props.children, (cell) => {
      if (!isValidElement(cell)) return cell
      const index = column
      column += Number(cell.props.colSpan) || 1
      const label = columns[index] || 'Acciones'
      const wide = Number(cell.props.colSpan) > 1
      const actions = /^(acciones|acción|opciones)$/i.test(label)
      const primary = index === 0 || /^(producto|cliente|empleado|material)$/i.test(label)
      const cellContent = labelControls(cell.props.children, `${label} · fila ${number}`)
      const detailLink = index === 0 && row.props.onClick && !containsControl(cell.props.children)
      return cloneElement(cell, { 'data-label': cell.props['data-label'] || label,
        className: [cell.props.className, wide ? 'erp-cell-wide' : '', actions ? 'erp-cell-actions' : '', primary ? 'erp-cell-primary' : ''].filter(Boolean).join(' ') },
      detailLink ? <button type="button" className="erp-detail-link" onClick={(e) => { e.stopPropagation(); row.props.onClick(e) }}>{cellContent}</button> : cellContent)
    })
    return cloneElement(row, {}, nextCells)
  })
  return <table {...props} className={`${className} erp-table ${simple ? 'erp-table-cards' : 'erp-table-scroll'}`}>
    {sections.map((section) => isValidElement(section) && ['tbody', 'tfoot'].includes(section.type)
      ? cloneElement(section, {}, decorateRows(section.props.children)) : section)}
  </table>
}

function containsControl(nodes) {
  return Children.toArray(nodes).some((n) => isValidElement(n) && (['button', 'input', 'select', 'textarea', 'a'].includes(n.type) || containsControl(n.props.children)))
}

export function RowActions({ children, className = '', style, onClick, primaryCount = 1 }) {
  const items = flatten(children).filter((child) => isValidElement(child))
  const primary = items.slice(0, primaryCount)
  const secondary = items.slice(primaryCount)
  return <div className={`actions erp-row-actions ${className}`} style={style} onClick={(e) => { e.stopPropagation(); onClick?.(e) }}>
    {primary}
    {secondary.length > 0 && <Menu position="bottom-end" withinPortal shadow="md" width={235}>
      <Menu.Target><button type="button" className="erp-more" aria-label="Más acciones"><MoreHorizontal size={18} aria-hidden="true" /></button></Menu.Target>
      <Menu.Dropdown><Menu.Label>Acciones disponibles</Menu.Label>{secondary.map((item, i) => {
        if (item.type !== 'button') return <Menu.Label key={item.key || i}>{item.props.children}</Menu.Label>
        const { onClick: action, disabled, title, children: content } = item.props
        const label = title || content
        return <Menu.Item key={item.key || i} disabled={disabled} color={item.props.className?.includes('danger') ? 'red' : undefined} onClick={action}>{label}</Menu.Item>
      })}</Menu.Dropdown>
    </Menu>}
  </div>
}

export function FormDialog({ title, children, onClose, busy = false, onSubmit, className = '', ...props }) {
  const id = useId()
  const [confirming, setConfirming] = useState(false)
  useFocusReturn({ opened: true })
  useEffect(() => {
    const update = () => setConfirming(!!document.querySelector('.swal2-container'))
    const observer = new MutationObserver(update)
    observer.observe(document.body, { childList: true })
    update()
    return () => observer.disconnect()
  }, [])
  const Tag = onSubmit ? 'form' : 'section'
  return <FocusTrap active={!busy && !confirming}><Tag {...props} role="dialog" aria-modal="true" aria-labelledby={id} className={`modal module-dialog ${className}`} onSubmit={onSubmit}
    onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose() } }}>
    <div className="module-dialog-heading"><h3 id={id}>{title}</h3><button type="button" className="btn-icon" disabled={busy} aria-label="Cerrar formulario" onClick={onClose}><X size={19} aria-hidden="true" /></button></div>
    {children}
  </Tag></FocusTrap>
}
