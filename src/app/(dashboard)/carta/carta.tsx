'use client'

import { useState } from 'react'
import Image from 'next/image'
import { ImageIcon, Loader2, Pencil, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { MEDIA_MAX_BYTES_BY_KIND, uploadAccountMedia } from '@/lib/storage/upload-media'
import { createClient } from '@/lib/supabase/client'

export interface Fila {
  id: string
  slug: string
  name: string
  description: string
  ingredients: string[]
  price: number
  category: string
  photo_url: string | null
  is_available: boolean
  stock_today: number | null
  position: number
}

const COLUMNAS =
  'id, slug, name, description, ingredients, price, category, photo_url, is_available, stock_today, position'

const NUEVA: Omit<Fila, 'id' | 'slug' | 'position'> = {
  name: '',
  description: '',
  ingredients: [],
  price: 0,
  category: '',
  photo_url: null,
  is_available: true,
  stock_today: null,
}

function idDe(nombre: string, usados: Set<string>): string {
  const base =
    nombre
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'producto'
  let id = base
  for (let n = 2; usados.has(id); n++) id = `${base}-${n}`
  return id
}

/** «12», «12.5» y «12,5» son números. Vacío o texto: null. */
const numero = (v: string) => (/^\d+([.,]\d{1,2})?$/.test(v.trim()) ? Number(v.trim().replace(',', '.')) : null)

export function Carta({
  inicial,
  accountId,
  moneda,
  puedeEditar,
}: {
  inicial: Fila[]
  accountId: string
  moneda: string
  puedeEditar: boolean
}) {
  const [filas, setFilas] = useState(inicial)
  const [editando, setEditando] = useState<Fila | typeof NUEVA | null>(null)

  async function cambiar(fila: Fila, cambio: Partial<Fila>) {
    setFilas((f) => f.map((x) => (x.id === fila.id ? { ...x, ...cambio } : x)))
    const { error } = await createClient().from('products').update(cambio).eq('id', fila.id)
    if (!error) return
    setFilas((f) => f.map((x) => (x.id === fila.id ? fila : x)))
    toast.error('No se guardó el cambio.')
  }

  async function guardar(datos: Fila | typeof NUEVA) {
    const db = createClient()
    const { name, description, ingredients, price, category, photo_url } = datos
    const campos = { name, description, ingredients, price, category, photo_url }
    const consulta =
      'id' in datos
        ? db.from('products').update(campos).eq('id', datos.id)
        : db.from('products').insert({
            ...campos,
            account_id: accountId,
            slug: idDe(name, new Set(filas.map((f) => f.slug))),
            position: Math.max(0, ...filas.map((f) => f.position)) + 1,
          })
    const { data, error } = await consulta.select(COLUMNAS).single()
    if (error) return toast.error('No se guardó el producto.')
    const fila = data as Fila
    setFilas((f) => ('id' in datos ? f.map((x) => (x.id === fila.id ? fila : x)) : [...f, fila]))
    setEditando(null)
  }

  async function borrar(fila: Fila) {
    const { error } = await createClient().from('products').delete().eq('id', fila.id)
    if (error) return toast.error('No se borró el producto.')
    setFilas((f) => f.filter((x) => x.id !== fila.id))
    setEditando(null)
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Carta de hoy</h1>
        {puedeEditar && (
          <Button onClick={() => setEditando(NUEVA)}>
            <Plus className="size-4" /> Agregar producto
          </Button>
        )}
      </div>

      {filas.length === 0 && <p className="py-12 text-center text-muted-foreground">La carta está vacía.</p>}

      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {filas.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
            {f.photo_url ? (
              <Image
                src={f.photo_url}
                alt=""
                width={56}
                height={56}
                unoptimized
                className="size-14 rounded-lg object-cover"
              />
            ) : (
              <span className="grid size-14 place-items-center rounded-lg bg-muted text-muted-foreground">
                <ImageIcon className="size-5" />
              </span>
            )}
            <p className={`min-w-40 flex-1 font-medium ${f.is_available ? '' : 'text-muted-foreground line-through'}`}>
              {f.name}
            </p>
            <Casilla
              etiqueta={`Precio (${moneda})`}
              nombre={f.name}
              valor={String(f.price)}
              bloqueada={!puedeEditar}
              alCambiar={(v) => {
                const n = numero(v)
                if (n === null) return false
                void cambiar(f, { price: n })
                return true
              }}
            />
            <Casilla
              etiqueta="Quedan hoy"
              nombre={f.name}
              valor={f.stock_today === null ? '' : String(f.stock_today)}
              bloqueada={!puedeEditar}
              alCambiar={(v) => {
                const n = v.trim() === '' ? null : numero(v)
                if (v.trim() !== '' && (n === null || !Number.isInteger(n))) return false
                void cambiar(f, { stock_today: n })
                return true
              }}
            />
            <label className="flex flex-col gap-2 text-xs text-muted-foreground">
              Se vende
              <Switch
                aria-label={`Se vende ${f.name}`}
                checked={f.is_available}
                disabled={!puedeEditar}
                onCheckedChange={(v) => void cambiar(f, { is_available: v })}
              />
            </label>
            {puedeEditar && (
              <Button variant="ghost" size="icon" aria-label={`Editar ${f.name}`} onClick={() => setEditando(f)}>
                <Pencil className="size-4" />
              </Button>
            )}
          </li>
        ))}
      </ul>

      {editando && (
        <Editor
          key={'id' in editando ? editando.id : 'nuevo'}
          datos={editando}
          alCerrar={() => setEditando(null)}
          alGuardar={guardar}
          alBorrar={'id' in editando ? () => borrar(editando) : undefined}
        />
      )}
    </div>
  )
}

/** Se guarda al salir de la casilla. Un valor que no sirve vuelve al anterior. */
function Casilla(props: {
  etiqueta: string
  nombre: string
  valor: string
  bloqueada: boolean
  alCambiar: (v: string) => boolean
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {props.etiqueta}
      <Input
        key={props.valor}
        aria-label={`${props.etiqueta}, ${props.nombre}`}
        inputMode="decimal"
        defaultValue={props.valor}
        placeholder="—"
        disabled={props.bloqueada}
        className="w-24 text-base text-foreground"
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        onBlur={(e) => {
          if (e.target.value === props.valor || props.alCambiar(e.target.value)) return
          e.target.value = props.valor
          toast.error('Escribe solo el número.')
        }}
      />
    </label>
  )
}

function Editor({
  datos,
  alCerrar,
  alGuardar,
  alBorrar,
}: {
  datos: Fila | typeof NUEVA
  alCerrar: () => void
  alGuardar: (d: Fila | typeof NUEVA) => Promise<unknown>
  alBorrar?: () => Promise<unknown>
}) {
  const [foto, setFoto] = useState(datos.photo_url)
  const [ocupado, setOcupado] = useState(false)
  const [confirma, setConfirma] = useState(false)

  async function hacer(tarea: () => Promise<unknown>) {
    setOcupado(true)
    try {
      await tarea()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar.')
    } finally {
      setOcupado(false)
    }
  }

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && alCerrar()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{alBorrar ? datos.name : 'Producto nuevo'}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            const d = new FormData(e.currentTarget)
            const v = (c: string) => String(d.get(c) ?? '').trim()
            const precio = numero(v('precio'))
            if (precio === null) return void toast.error('Escribe el precio solo con números.')
            void hacer(() =>
              alGuardar({
                ...datos,
                name: v('nombre'),
                description: v('descripcion'),
                ingredients: v('ingredientes').split(',').map((x) => x.trim()).filter(Boolean),
                price: precio,
                category: v('categoria'),
                photo_url: foto,
              }),
            )
          }}
        >
          <Campo id="nombre" etiqueta="Nombre" valor={datos.name} requerido />
          <div className="grid grid-cols-2 gap-4">
            <Campo id="precio" etiqueta="Precio" valor={datos.price ? String(datos.price) : ''} requerido />
            <Campo id="categoria" etiqueta="Categoría" valor={datos.category} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="descripcion">Descripción</Label>
            <Textarea id="descripcion" name="descripcion" defaultValue={datos.description} rows={2} />
          </div>
          <Campo id="ingredientes" etiqueta="Ingredientes, separados por comas" valor={datos.ingredients.join(', ')} />
          <div className="space-y-2">
            <Label htmlFor="foto">Foto</Label>
            <div className="flex items-center gap-4">
              {foto && (
                <Image src={foto} alt="" width={72} height={72} unoptimized className="size-18 rounded-lg object-cover" />
              )}
              <Input
                id="foto"
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => {
                  const archivo = e.target.files?.[0]
                  if (!archivo) return
                  if (archivo.size > MEDIA_MAX_BYTES_BY_KIND.image) {
                    e.target.value = ''
                    return void toast.error('La foto pesa más de 5 MB.')
                  }
                  void hacer(async () => setFoto((await uploadAccountMedia('chat-media', archivo)).mediaUrl))
                }}
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            {alBorrar && (
              <Button
                type="button"
                variant="destructive"
                className="sm:mr-auto"
                disabled={ocupado}
                onClick={() => (confirma ? void hacer(alBorrar) : setConfirma(true))}
              >
                {confirma ? 'Sí, borrar' : 'Borrar'}
              </Button>
            )}
            <Button type="submit" disabled={ocupado}>
              {ocupado && <Loader2 className="size-4 animate-spin" />}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Campo({ id, etiqueta, valor, requerido }: { id: string; etiqueta: string; valor: string; requerido?: boolean }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{etiqueta}</Label>
      <Input id={id} name={id} defaultValue={valor} required={requerido} />
    </div>
  )
}
