// @vitest-environment jsdom
/**
 * Alum Base UI behaviour.
 *
 * Mounts the real components rather than loading the app in a browser: the app
 * redirects to Google Sign-In, so a browser check cannot reach this page
 * without live credentials. Mounting also lets each interaction be asserted
 * directly, which is the stronger test.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { SearchBox, Combobox, Chip, Pager, SkeletonRows, Toast } from '../components/AlumUI'

afterEach(cleanup)

describe('SearchBox', () => {
  it('reports what the user typed, on every keystroke', () => {
    const onChange = vi.fn()
    render(<SearchBox value="" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Search alumni'), { target: { value: 'rohit' } })
    expect(onChange).toHaveBeenCalledWith('rohit')
  })

  it('shows a clear button only once there is text, and clears on click', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SearchBox value="" onChange={onChange} />)
    expect(screen.queryByLabelText('Clear search')).toBeNull()
    rerender(<SearchBox value="rohit" onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Clear search'))
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('clears on Escape so the keyboard can undo a search', () => {
    const onChange = vi.fn()
    render(<SearchBox value="rohit" onChange={onChange} />)
    fireEvent.keyDown(screen.getByLabelText('Search alumni'), { key: 'Escape' })
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('announces the result count to screen readers', () => {
    render(<SearchBox value="x" onChange={() => {}} resultCount={42} />)
    expect(screen.getByText('42 results')).toBeTruthy()
  })

  it('focuses on "/" from anywhere on the page', () => {
    render(<SearchBox value="" onChange={() => {}} />)
    const input = screen.getByLabelText('Search alumni')
    expect(document.activeElement).not.toBe(input)
    fireEvent.keyDown(window, { key: '/' })
    expect(document.activeElement).toBe(input)
  })

  it('does not steal "/" while the user is typing in another field', () => {
    render(
      <>
        <input aria-label="other" />
        <SearchBox value="" onChange={() => {}} />
      </>,
    )
    const other = screen.getByLabelText('other')
    other.focus()
    fireEvent.keyDown(other, { key: '/' })
    expect(document.activeElement).toBe(other)
  })
})

describe('Combobox — the 4,334-company facet', () => {
  const options = [
    { value: 'Deloitte', count: 120 },
    { value: 'Infosys', count: 90 },
    { value: 'Delhivery', count: 5 },
  ]

  it('is closed until opened, so 4k options never render upfront', () => {
    render(<Combobox value="" onChange={() => {}} options={options} label="Company" />)
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.click(screen.getByLabelText('Company'))
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('filters its own options as you type', () => {
    render(<Combobox value="" onChange={() => {}} options={options} label="Company" />)
    fireEvent.click(screen.getByLabelText('Company'))
    fireEvent.change(screen.getByLabelText('Filter Company'), { target: { value: 'del' } })
    const box = screen.getByRole('listbox')
    expect(within(box).getByText('Deloitte')).toBeTruthy()
    expect(within(box).getByText('Delhivery')).toBeTruthy()
    expect(within(box).queryByText('Infosys')).toBeNull()
  })

  it('caps how many options render and says how many are hidden', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ value: `Co ${i}`, count: 1 }))
    render(<Combobox value="" onChange={() => {}} options={many} label="Company" limit={50} />)
    fireEvent.click(screen.getByLabelText('Company'))
    expect(screen.getAllByRole('option').length).toBeLessThanOrEqual(51) // +1 for "Any"
    expect(screen.getByText(/450 more/)).toBeTruthy()
  })

  it('selects with a click and closes', () => {
    const onChange = vi.fn()
    render(<Combobox value="" onChange={onChange} options={options} label="Company" />)
    fireEvent.click(screen.getByLabelText('Company'))
    fireEvent.click(screen.getByText('Infosys'))
    expect(onChange).toHaveBeenCalledWith('Infosys')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('selects with the keyboard', () => {
    const onChange = vi.fn()
    render(<Combobox value="" onChange={onChange} options={options} label="Company" />)
    fireEvent.click(screen.getByLabelText('Company'))
    const filter = screen.getByLabelText('Filter Company')
    fireEvent.keyDown(filter, { key: 'ArrowDown' })
    fireEvent.keyDown(filter, { key: 'Enter' })
    expect(onChange).toHaveBeenCalled()
  })

  it('offers a way back to "Any"', () => {
    const onChange = vi.fn()
    render(<Combobox value="Infosys" onChange={onChange} options={options} label="Company" placeholder="Any company" />)
    fireEvent.click(screen.getByLabelText('Company'))
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Any company'))
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('says so when nothing matches', () => {
    render(<Combobox value="" onChange={() => {}} options={options} label="Company" />)
    fireEvent.click(screen.getByLabelText('Company'))
    fireEvent.change(screen.getByLabelText('Filter Company'), { target: { value: 'zzzz' } })
    expect(screen.getByText('No match')).toBeTruthy()
  })
})

describe('Chip', () => {
  it('conveys its state through aria-pressed, not colour alone', () => {
    const { rerender } = render(<Chip active={false} onClick={() => {}}>Has phone</Chip>)
    expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('false')
    rerender(<Chip active onClick={() => {}}>Has phone</Chip>)
    expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('true')
  })
})

describe('Pager', () => {
  const base = {
    page: 5, totalPages: 20, totalRows: 1000, pageSize: 50,
    pageList: [1, '…', 4, 5, 6, '…', 20],
    onPage: vi.fn(), onPageSize: vi.fn(),
  }

  beforeEach(() => { base.onPage = vi.fn(); base.onPageSize = vi.fn() })

  it('states the range and the true total, not the page count', () => {
    render(<Pager {...base} />)
    expect(screen.getByText(/201–250/)).toBeTruthy()
    expect(screen.getByText(/1,000/)).toBeTruthy()
  })

  it('supports a custom item label and page-size label', () => {
    render(<Pager {...base} itemLabel="companies" pageSizeLabel="Companies" />)
    expect(screen.getByText(/of 1,000 companies/)).toBeTruthy()
    expect(screen.getByLabelText('Companies per page')).toBeTruthy()
  })

  it('shows a separate label when an option carries one', () => {
    // Ownership passes uid as the value and the person's name as the label,
    // so the list must render the name, not the uid.
    const opts = [{ value: 'uid-abc123', label: 'Khushi Sharda' }]
    render(<Combobox value="uid-abc123" onChange={() => {}} options={opts} label="Owner" />)
    expect(screen.getByText('Khushi Sharda')).toBeTruthy()
    expect(screen.queryByText('uid-abc123')).toBeNull()
  })

  it('filters on the visible label, not the underlying value', () => {
    // Searching a uid would make the box feel broken.
    const opts = [
      { value: 'uid-1', label: 'Khushi Sharda' },
      { value: 'uid-2', label: 'Jatin Kumar' },
    ]
    render(<Combobox value="" onChange={() => {}} options={opts} label="Owner" />)
    fireEvent.click(screen.getByRole('button'))
    fireEvent.change(screen.getByLabelText('Filter Owner'), { target: { value: 'khu' } })
    expect(screen.getByText('Khushi Sharda')).toBeTruthy()
    expect(screen.queryByText('Jatin Kumar')).toBeNull()
  })

  it('marks the current page for assistive tech', () => {
    render(<Pager {...base} />)
    expect(screen.getByLabelText('Page 5').getAttribute('aria-current')).toBe('page')
  })

  it('disables first/prev on page 1 and last/next on the final page', () => {
    const { rerender } = render(<Pager {...base} page={1} />)
    expect(screen.getByLabelText('First page').disabled).toBe(true)
    expect(screen.getByLabelText('Previous page').disabled).toBe(true)
    rerender(<Pager {...base} page={20} />)
    expect(screen.getByLabelText('Next page').disabled).toBe(true)
    expect(screen.getByLabelText('Last page').disabled).toBe(true)
  })

  it('jumps to a page', () => {
    render(<Pager {...base} />)
    fireEvent.click(screen.getByLabelText('Page 6'))
    expect(base.onPage).toHaveBeenCalledWith(6)
  })

  it('changes page size', () => {
    render(<Pager {...base} />)
    fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '100' } })
    expect(base.onPageSize).toHaveBeenCalledWith(100)
  })

  it('ignores an out-of-range jump instead of navigating nowhere', () => {
    render(<Pager {...base} />)
    const input = screen.getByLabelText('Go to')
    fireEvent.change(input, { target: { value: '999' } })
    fireEvent.submit(input.closest('form'))
    expect(base.onPage).not.toHaveBeenCalled()
  })

  it('collapses to prev/next on a narrow screen', () => {
    render(<Pager {...base} narrow />)
    expect(screen.getByText('Page 5 of 20')).toBeTruthy()
    expect(screen.queryByLabelText('Page 6')).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Pagination' })).toBeTruthy()
  })

  it('says "No records" rather than "0–0 of 0"', () => {
    render(<Pager {...base} totalRows={0} page={1} totalPages={1} pageList={[1]} />)
    expect(screen.getByText('No records')).toBeTruthy()
  })
})

describe('Toast', () => {
  it('offers Undo only when an undo was supplied', () => {
    const onUndo = vi.fn()
    const { rerender } = render(
      <Toast toast={{ message: 'Saved', undo: null }} onUndo={onUndo} onDismiss={() => {}} />,
    )
    expect(screen.queryByText('Undo')).toBeNull()
    rerender(
      <Toast toast={{ message: 'Saved', undo: () => {} }} onUndo={onUndo} onDismiss={() => {}} />,
    )
    fireEvent.click(screen.getByText('Undo'))
    expect(onUndo).toHaveBeenCalled()
  })

  it('is announced politely, not assertively', () => {
    render(<Toast toast={{ message: 'Saved' }} onDismiss={() => {}} />)
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite')
  })

  it('renders nothing when there is no toast', () => {
    const { container } = render(<Toast toast={null} onDismiss={() => {}} />)
    expect(container.firstChild).toBeNull()
  })
})

describe('SkeletonRows', () => {
  it('is hidden from assistive tech — it carries no information', () => {
    const { container } = render(<SkeletonRows rows={3} />)
    expect(container.firstChild.getAttribute('aria-hidden')).toBe('true')
  })
})
