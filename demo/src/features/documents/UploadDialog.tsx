import { zodResolver } from '@hookform/resolvers/zod'
import { Upload } from 'lucide-react'
import { useCallback, useId, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useOrganizationDiscovery, useToast, useUploadDocument } from '@/hooks'

const uploadSchema = z.object({
  organizationId: z.string().min(1, 'Organization is required'),
})

type UploadFormData = z.infer<typeof uploadSchema>

interface UploadDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function UploadDialog({ open, onOpenChange }: UploadDialogProps): React.ReactElement {
  const toast = useToast()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileInputId = useId()
  const { data: organizations, isLoading: orgsLoading } = useOrganizationDiscovery()
  const uploadMutation = useUploadDocument()

  const form = useForm<UploadFormData>({
    resolver: zodResolver(uploadSchema),
    defaultValues: {
      organizationId: '',
    },
  })

  const onFormSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>): void => {
      event.preventDefault()
      void form.handleSubmit((data: UploadFormData) => {
        const target = organizations?.find(
          (organization) => organization.id === data.organizationId
        )
        if (!target?.enabled) {
          toast.error(
            target
              ? 'Disabled organizations cannot receive uploads.'
              : 'Select an available organization.'
          )
          return
        }
        const files = fileInputRef.current?.files
        if (!files || files.length === 0) {
          toast.error('Please select a file')
          return
        }

        const file = files[0]
        if (!file) {
          toast.error('Please select a file')
          return
        }

        uploadMutation.mutate(
          { file, organizationId: data.organizationId },
          {
            onSuccess: () => {
              toast.success('Document uploaded successfully')
              onOpenChange(false)
              form.reset()
              if (fileInputRef.current) {
                fileInputRef.current.value = ''
              }
            },
            onError: (error) => {
              toast.error(error.message)
            },
          }
        )
      })()
    },
    [toast, uploadMutation, onOpenChange, form, organizations]
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload Document</DialogTitle>
          <DialogDescription>Upload a file to an organization</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={onFormSubmit} className="space-y-4">
            <FormField
              control={form.control}
              name="organizationId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Organization</FormLabel>
                  <Select
                    onValueChange={field.onChange}
                    defaultValue={field.value}
                    disabled={orgsLoading}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Select organization" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent className="max-h-[var(--radix-select-content-available-height)]">
                      {organizations?.map((org) => (
                        <SelectItem key={org.id} value={org.id} disabled={!org.enabled}>
                          {org.name}
                          {org.enabled ? '' : ' (Disabled)'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="space-y-2">
              <Label htmlFor={fileInputId}>File</Label>
              <Input id={fileInputId} ref={fileInputRef} type="file" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="submit" disabled={uploadMutation.isPending}>
                <Upload className="mr-2 h-4 w-4" />
                {uploadMutation.isPending ? 'Uploading...' : 'Upload'}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
