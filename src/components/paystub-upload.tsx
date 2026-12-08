import { useRef, useState, type ChangeEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CirclePlus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { paycheckDeposits } from '@/lib/budget'
import { useBudget } from '@/lib/budget-context'
import { formatLongDate } from '@/lib/format'
import { averageMonthlyNet } from '@/lib/income'
import { parseAdpPaystub, type Paystub } from '@/lib/paystub'
import { usePaystubs } from '@/lib/paystub-context'
import { requestAddTransaction } from '@/lib/spending-context'
import { cn } from '@/lib/utils'

async function readPaystubFile(file: File): Promise<Paystub> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error(`${file.name} is not a PDF.`)
  }

  const { extractPdfTextItems } = await import('@/lib/extract-pdf')
  const items = await extractPdfTextItems(file)
  const parsed = parseAdpPaystub(items)
  return {
    ...parsed,
    id: crypto.randomUUID(),
    fileName: file.name,
    uploadedAt: new Date().toISOString(),
  }
}

const MAX_FILES = 20

function summaryMessage(saved: number, skipped: number, failed: string[]) {
  const parts: string[] = []
  if (saved > 0) {
    parts.push(`Saved ${saved} paycheck${saved === 1 ? '' : 's'}.`)
  }
  if (skipped > 0) {
    parts.push(
      `Skipped ${skipped} that already ${skipped === 1 ? 'has' : 'have'} that pay date.`,
    )
  }
  if (failed.length > 0) {
    parts.push(`Could not read ${failed.join(', ')}.`)
  }
  return parts.join(' ')
}

export function PaystubUploadButton({
  className,
  iconOnly = false,
  floating = false,
}: {
  className?: string
  iconOnly?: boolean
  floating?: boolean
}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { paystubs, upsertPaystub } = usePaystubs()
  const { accounts, expenses, debts, addAccountActivity } = useBudget()
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(
    null,
  )
  const [message, setMessage] = useState<string | null>(null)
  const [pendingStub, setPendingStub] = useState<Paystub | null>(null)
  const addingSpend = pathname === '/spending'

  const busy = progress != null

  function saveNewPaystub(stub: Paystub) {
    upsertPaystub(stub)
    const year = new Date().getFullYear()
    const stubs = stub.payDate.startsWith(String(year))
      ? [...paystubs.filter((item) => item.payDate !== stub.payDate), stub]
      : paystubs
    addAccountActivity(
      paycheckDeposits({
        paystubId: stub.id,
        payDate: stub.payDate,
        accounts,
        expenses,
        debts,
        monthlyNet: averageMonthlyNet(stubs, year),
      }),
    )
  }

  async function handleFiles(fileList: FileList) {
    const files = [...fileList]
    if (files.length === 0) return

    if (files.length > MAX_FILES) {
      setMessage(`Upload up to ${MAX_FILES} PDFs at a time.`)
      return
    }

    setMessage(null)

    if (files.length === 1) {
      setProgress({ current: 1, total: 1 })
      try {
        const stub = await readPaystubFile(files[0])
        if (paystubs.some((item) => item.payDate === stub.payDate)) {
          setPendingStub(stub)
          return
        }
        saveNewPaystub(stub)
      } catch (caught) {
        setMessage(
          caught instanceof Error
            ? caught.message
            : 'Could not read that paystub PDF.',
        )
      } finally {
        setProgress(null)
      }
      return
    }

    const knownDates = new Set(paystubs.map((item) => item.payDate))
    let saved = 0
    let skipped = 0
    const failed: string[] = []

    setProgress({ current: 0, total: files.length })
    for (const [index, file] of files.entries()) {
      setProgress({ current: index + 1, total: files.length })
      try {
        const stub = await readPaystubFile(file)
        if (knownDates.has(stub.payDate)) {
          skipped += 1
          continue
        }
        saveNewPaystub(stub)
        knownDates.add(stub.payDate)
        saved += 1
      } catch (caught) {
        failed.push(
          file.name ||
            (caught instanceof Error ? caught.message : 'one file'),
        )
      }
    }
    setProgress(null)

    if (skipped > 0 || failed.length > 0 || saved > 1) {
      setMessage(
        summaryMessage(saved, skipped, failed) ||
          'None of those files could be added.',
      )
    }
  }

  function onInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files
    if (files && files.length > 0) void handleFiles(files)
    event.target.value = ''
  }

  function onPress() {
    if (addingSpend) {
      requestAddTransaction()
      return
    }
    inputRef.current?.click()
  }

  function chooseTransaction() {
    if (pathname === '/spending') {
      requestAddTransaction()
      return
    }
    navigate('/spending')
    requestAddTransaction()
  }

  const label = progress
    ? `Reading ${progress.current}/${progress.total}`
    : addingSpend
      ? 'Add transaction'
      : 'Upload income'

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="sr-only"
        onChange={onInputChange}
      />
      {floating ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={busy}
              className={cn(
                'fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 size-12 rounded-full border-black/10 bg-white/70 text-neutral-900 shadow-lg backdrop-blur-md hover:bg-white/85 lg:hidden',
                className,
              )}
              aria-label="Add"
            >
              <CirclePlus className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" sideOffset={8}>
            <DropdownMenuItem onSelect={() => inputRef.current?.click()}>
              Upload income
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={chooseTransaction}>
              Add transaction
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          type="button"
          variant={iconOnly ? 'ghost' : 'outline'}
          size={iconOnly ? 'icon' : 'sm'}
          disabled={busy}
          className={cn(iconOnly && 'hover-fill hover-fill-icon', className)}
          onClick={onPress}
          aria-label={label}
        >
          <CirclePlus />
          {iconOnly ? null : progress ? (
            `Reading ${progress.current}/${progress.total}…`
          ) : addingSpend ? (
            'Add'
          ) : (
            'Upload income'
          )}
        </Button>
      )}

      <AlertDialog
        open={pendingStub != null}
        onOpenChange={(open) => {
          if (!open) setPendingStub(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Duplicate paycheck</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingStub
                ? `A paycheck for ${formatLongDate(pendingStub.payDate)} is already saved. Skip this file or replace the existing one.`
                : 'This paycheck is already saved.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setPendingStub(null)}>
              Skip
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingStub) upsertPaystub(pendingStub)
                setPendingStub(null)
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={message != null}
        onOpenChange={(open) => {
          if (!open) setMessage(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Upload</AlertDialogTitle>
            <AlertDialogDescription>{message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setMessage(null)}>
              OK
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
