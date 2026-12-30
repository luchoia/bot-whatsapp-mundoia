'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import type { NumeroZernio } from '@/lib/whatsapp/zernio';

interface Plantilla {
  nombre: string;
  cuerpo: string;
  ejemplos: string[];
  estado: string | null;
  motivo: string | null;
}

interface Estado {
  conectado: boolean;
  numero?: NumeroZernio | null;
  recibe?: boolean;
  plantilla: Plantilla | null;
}

const ESTADO_PLANTILLA: Record<string, string> = {
  APPROVED: 'Aprobada por WhatsApp',
  PENDING: 'En revisión de Meta',
  REJECTED: 'Rechazada por Meta',
  PAUSED: 'Pausada por Meta',
  DISABLED: 'Desactivada por Meta',
};

async function pedir<T>(url: string, cuerpo?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: cuerpo ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(datos.error ?? 'No hubo respuesta del servidor');
  return datos as T;
}

export function ZernioConnect() {
  const { canEditSettings } = useAuth();
  const [estado, setEstado] = useState<Estado | null>(null);
  const [llave, setLlave] = useState('');
  const [numeros, setNumeros] = useState<NumeroZernio[] | null>(null);
  const [telefono, setTelefono] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [cambiar, setCambiar] = useState(false);

  const cargar = useCallback(
    () =>
      pedir<Estado>('/api/zernio/config')
        .then(setEstado)
        .catch((e: Error) => {
          setEstado({ conectado: false, plantilla: null });
          toast.error(e.message);
        }),
    [],
  );
  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function hacer(tarea: () => Promise<void>) {
    setOcupado(true);
    try {
      await tarea();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  const buscar = () =>
    hacer(async () => {
      const r = await pedir<{ numeros: NumeroZernio[] }>('/api/zernio/config', { llave });
      setNumeros(r.numeros);
    });

  const conectar = (n: NumeroZernio) =>
    hacer(async () => {
      await pedir('/api/zernio/config', { llave, numero: n.id, telefono });
      toast.success(
        n.prueba
          ? 'Zernio te mandó un mensaje. Contéstalo y después escríbele a tu bot.'
          : `Conectado: ${n.numero}`,
      );
      setLlave('');
      setNumeros(null);
      setCambiar(false);
      await cargar();
    });

  const crearPlantilla = (p: Plantilla) =>
    hacer(async () => {
      await pedir('/api/whatsapp/templates/submit', {
        name: p.nombre,
        category: 'Marketing',
        language: 'es',
        body_text: p.cuerpo,
        ...(p.ejemplos.length ? { sample_values: { body: p.ejemplos } } : {}),
      });
      toast.success('Plantilla enviada a Meta.');
      await cargar();
    });

  if (!estado) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  const { numero, plantilla } = estado;
  return (
    <section className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>WhatsApp por Zernio</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {estado.conectado && numero && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <CheckCircle2 className="size-5 text-primary" />
              <span className="font-medium">
                {numero.nombre} · {numero.numero}
              </span>
              <span className="text-muted-foreground">
                {estado.recibe ? 'Recibe mensajes' : 'No recibe mensajes: conéctalo otra vez'}
              </span>
              {canEditSettings && !cambiar && (
                <Button variant="outline" size="sm" onClick={() => setCambiar(true)}>
                  Cambiar número
                </Button>
              )}
            </div>
          )}

          {canEditSettings && (!estado.conectado || cambiar) && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void buscar();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="llave-zernio">Llave de Zernio</Label>
                <div className="flex flex-wrap gap-2">
                  <Input
                    id="llave-zernio"
                    type="password"
                    autoComplete="off"
                    placeholder="sk_…"
                    className="max-w-md"
                    value={llave}
                    onChange={(e) => {
                      setLlave(e.target.value);
                      setNumeros(null);
                    }}
                  />
                  <Button type="submit" disabled={ocupado || !llave.trim()}>
                    {ocupado && <Loader2 className="size-4 animate-spin" />}
                    Ver mis números
                  </Button>
                </div>
              </div>
              <a
                href="https://zernio.com/dashboard/api-keys"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
              >
                Crear la llave en Zernio <ExternalLink className="size-3.5" />
              </a>
            </form>
          )}

          {numeros?.length === 0 && (
            <p className="text-sm">
              Tu cuenta de Zernio no tiene un WhatsApp conectado. Conéctalo en Zernio y vuelve a tocar «Ver mis
              números».
            </p>
          )}
          {numeros?.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{n.nombre}</p>
                <p className="text-muted-foreground">{n.numero}</p>
              </div>
              {n.prueba && (
                <Input
                  aria-label="Tu WhatsApp"
                  type="tel"
                  placeholder="Tu WhatsApp: +57 300 123 4567"
                  className="w-64"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                />
              )}
              <Button disabled={ocupado || (n.prueba && !telefono.trim())} onClick={() => conectar(n)}>
                Conectar
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      {plantilla && (
        <Card>
          <CardHeader>
            <CardTitle>Plantilla de seguimiento</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="max-w-prose rounded-lg bg-muted p-3 whitespace-pre-wrap">{plantilla.cuerpo}</p>
            {plantilla.estado ? (
              <p>
                {ESTADO_PLANTILLA[plantilla.estado] ?? plantilla.estado}
                {plantilla.motivo ? `: ${plantilla.motivo}` : ''}
              </p>
            ) : (
              canEditSettings && (
                <Button
                  disabled={ocupado || !estado.conectado || numero?.prueba}
                  onClick={() => crearPlantilla(plantilla)}
                >
                  Enviar a revisión de Meta
                </Button>
              )
            )}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
