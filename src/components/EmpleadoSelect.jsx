import { useId, useState } from 'react'
import { Combobox, InputBase, useCombobox } from '@mantine/core'
import './EmpleadoSelect.css'

function EtiquetaEmpleado({ empleado }) {
  return <span className="employee-select-label"><span className="employee-select-name">{empleado.nombre}</span>{empleado.cargo && <span className="employee-select-role">{empleado.cargo}</span>}{(empleado.activo === false || empleado.activo === 0) && <span className="employee-select-inactive">Inactivo</span>}</span>
}

export default function EmpleadoSelect({ empleados = [], value, onChange, id, label = 'Empleado', placeholder = 'Seleccionar empleado…', disabled = false, allowEmpty = true }) {
  const autoId = useId()
  const [buscar, setBuscar] = useState('')
  const store = useCombobox({ onDropdownClose: () => { store.resetSelectedOption(); setBuscar('') } })
  const seleccionado = empleados.find((e) => String(e.id) === String(value))
  const visibles = empleados.filter((e) => `${e.nombre} ${e.cargo || ''}`.toLocaleLowerCase('es').includes(buscar.trim().toLocaleLowerCase('es')))
  return <Combobox store={store} withinPortal={false} onOptionSubmit={(valor) => { onChange(valor); store.closeDropdown() }}>
    <Combobox.Target>
      <InputBase id={id || autoId} component="button" type="button" pointer disabled={disabled} aria-label={label} className="employee-select" rightSection={<Combobox.Chevron />} rightSectionPointerEvents="none" onClick={() => store.toggleDropdown()}>
        {seleccionado ? <EtiquetaEmpleado empleado={seleccionado} /> : <span className="employee-select-placeholder">{placeholder}</span>}
      </InputBase>
    </Combobox.Target>
    <Combobox.Dropdown className="employee-select-dropdown">
      {empleados.length > 8 && <Combobox.Search aria-label="Buscar empleado por nombre o cargo" placeholder="Buscar nombre o cargo…" value={buscar} onChange={(e) => { setBuscar(e.currentTarget.value); store.updateSelectedOptionIndex() }} />}
      <Combobox.Options className="employee-select-options">
        {allowEmpty && !buscar && <Combobox.Option value="">{placeholder}</Combobox.Option>}
        {visibles.map((e) => <Combobox.Option key={e.id} value={String(e.id)} active={String(e.id) === String(value)}><EtiquetaEmpleado empleado={e} /></Combobox.Option>)}
        {visibles.length === 0 && <Combobox.Empty>No hay empleados que coincidan.</Combobox.Empty>}
      </Combobox.Options>
    </Combobox.Dropdown>
  </Combobox>
}
