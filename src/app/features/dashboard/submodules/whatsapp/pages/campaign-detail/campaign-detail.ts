import { Component, ChangeDetectionStrategy, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import {
  WhatsappS, Campana, ResumenCampana, Grupo, LineaHistorico, PlanificarResultado
} from '../../services/whatsapp-s';
import {
  explicarError, claseEstadoCampana, claseEstadoEnvio, ETIQUETA_ENVIO, ETIQUETA_MOTIVO
} from '../../services/ui';

/**
 * Detalle de una campaña: elegir destinatarios, arrancar, y ver qué pasó.
 *
 * La pantalla está ordenada por el flujo real —destinatarios, arrancar,
 * seguimiento— y no por la estructura de datos. Una campaña recién creada no tiene
 * a nadie, así que lo primero que se ve es cómo elegir a quién.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-wa-campaign-detail',
  imports: [CommonModule, FormsModule, MatIconModule, RouterLink],
  templateUrl: './campaign-detail.html',
  styleUrls: ['../../styles/whatsapp-common.css', './campaign-detail.css']
})
export class CampaignDetail implements OnInit {
  private api = inject(WhatsappS);
  private ruta = inject(ActivatedRoute);
  private router = inject(Router);

  readonly campana = signal<Campana | null>(null);
  readonly resumen = signal<ResumenCampana | null>(null);
  readonly grupos = signal<Grupo[]>([]);
  readonly envios = signal<LineaHistorico[]>([]);
  readonly ultimoPlanificado = signal<PlanificarResultado | null>(null);

  readonly cargando = signal(true);
  readonly trabajando = signal(false);
  readonly error = signal<string | null>(null);

  grupoElegido = '';
  filtroEstado = '';

  readonly estadosFiltrables = [
    'PENDIENTE', 'RECLAMADO', 'ENVIADO', 'RESPONDIO',
    'FALLIDO', 'SIN_WHATSAPP', 'NUMERO_INVALIDO', 'VENCIDO', 'OMITIDO_OPTOUT'
  ];

  private id(): string { return this.ruta.snapshot.paramMap.get('id')!; }

  /** Sin destinatarios no hay nada que arrancar; es el paso que falta casi siempre. */
  readonly sinDestinatarios = computed(() => (this.resumen()?.total ?? 0) === 0);

  readonly puedeArrancar = computed(() => {
    const c = this.campana();
    return !!c && !this.sinDestinatarios() && (c.estado === 'PROGRAMADA' || c.estado === 'PAUSADA');
  });
  readonly puedePausar = computed(() => this.campana()?.estado === 'EN_CURSO');
  readonly puedeCancelar = computed(() => {
    const e = this.campana()?.estado;
    return e === 'BORRADOR' || e === 'PROGRAMADA' || e === 'EN_CURSO' || e === 'PAUSADA';
  });
  readonly puedePlanificar = computed(() => {
    const e = this.campana()?.estado;
    return e === 'BORRADOR' || e === 'PROGRAMADA';
  });

  /** Conteos por estado, ordenados para leerse de mejor a peor. */
  readonly desglose = computed(() => {
    const r = this.resumen();
    if (!r) return [];
    const orden = ['RESPONDIO', 'ENVIADO', 'RECLAMADO', 'PENDIENTE', 'SIN_WHATSAPP',
                   'NUMERO_INVALIDO', 'FALLIDO', 'VENCIDO', 'OMITIDO_OPTOUT', 'CANCELADO'];
    return orden
      .filter(e => (r.por_estado[e] ?? 0) > 0)
      .map(e => ({ estado: e, etiqueta: ETIQUETA_ENVIO[e] ?? e, n: r.por_estado[e] }));
  });

  async ngOnInit(): Promise<void> { await this.cargar(); }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [campanas, resumen, grupos, envios] = await Promise.all([
        this.api.campanas(),
        this.api.resumenCampana(this.id()),
        this.api.grupos(),
        this.api.historicoCampana(this.id(), this.filtroEstado || undefined)
      ]);
      this.campana.set(campanas.find(c => c.id === this.id()) ?? null);
      this.resumen.set(resumen);
      this.grupos.set(grupos);
      this.envios.set(envios);
      if (this.campana()?.grupo_id) this.grupoElegido = this.campana()!.grupo_id!;
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.cargando.set(false);
    }
  }

  async planificar(): Promise<void> {
    if (!this.grupoElegido) { this.error.set('Elige un grupo.'); return; }
    await this.accion(async () => {
      const r = await this.api.planificarDesdeGrupo(this.id(), this.grupoElegido);
      this.ultimoPlanificado.set(r);
    });
  }

  async arrancar(): Promise<void> {
    // Confirmación explícita: a partir de aquí salen mensajes a personas reales.
    const total = this.resumen()?.por_estado['PENDIENTE'] ?? 0;
    if (!confirm(`Se van a enviar ${total} mensajes a trabajadores reales. ¿Continuar?`)) return;
    await this.accion(() => this.api.arrancar(this.id()));
  }

  async pausar(): Promise<void> { await this.accion(() => this.api.pausar(this.id())); }

  async cancelar(): Promise<void> {
    if (!confirm('Se cancelará lo que todavía no ha salido. Lo ya enviado no se puede deshacer.')) return;
    await this.accion(() => this.api.cancelar(this.id()));
  }

  async replicar(): Promise<void> {
    try {
      const copia = await this.api.duplicar(this.id());
      this.router.navigate(['/dashboard/whatsapp/campanas', copia.id]);
    } catch (err) { this.error.set(explicarError(err)); }
  }

  /** Repite a EXACTAMENTE la misma gente, re-renderizando con el texto actual. */
  async planificarMismaGente(): Promise<void> {
    const origen = this.campana()?.duplicada_de;
    if (!origen) return;
    await this.accion(async () => {
      const r = await this.api.planificarDesdeCampana(this.id(), origen);
      this.ultimoPlanificado.set(r);
    });
  }

  async filtrar(): Promise<void> {
    try {
      this.envios.set(await this.api.historicoCampana(this.id(), this.filtroEstado || undefined));
    } catch (err) { this.error.set(explicarError(err)); }
  }

  private async accion(fn: () => Promise<unknown>): Promise<void> {
    this.trabajando.set(true);
    this.error.set(null);
    try {
      await fn();
      await this.cargar();
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.trabajando.set(false);
    }
  }

  claseCampana(e: string): string { return claseEstadoCampana(e); }
  claseEnvio(e: string): string { return claseEstadoEnvio(e); }
  etiquetaEnvio(e: string): string { return ETIQUETA_ENVIO[e] ?? e; }
  etiquetaMotivo(m: string | null): string | null {
    return m ? (ETIQUETA_MOTIVO[m] ?? m) : null;
  }
}
