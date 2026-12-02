import { Component, ChangeDetectionStrategy, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { WhatsappS, HistoricoPersona } from '../../services/whatsapp-s';
import { explicarError, claseEstadoEnvio, ETIQUETA_ENVIO, ETIQUETA_MOTIVO } from '../../services/ui';

/**
 * "¿A esta persona ya le avisamos?"
 *
 * Se busca por cédula —que es como se piensa en contratación— o por teléfono,
 * que es lo útil cuando entra una respuesta de un número y hay que saber de qué va.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-wa-person-history',
  imports: [CommonModule, FormsModule, MatIconModule, RouterLink],
  templateUrl: './person-history.html',
  styleUrls: ['../../styles/whatsapp-common.css', './person-history.css']
})
export class PersonHistory {
  private api = inject(WhatsappS);

  readonly resultado = signal<HistoricoPersona | null>(null);
  readonly buscando = signal(false);
  readonly error = signal<string | null>(null);
  readonly buscado = signal(false);

  termino = '';

  async buscar(): Promise<void> {
    const t = this.termino.trim();
    if (!t) return;
    this.buscando.set(true);
    this.error.set(null);
    try {
      // Un documento son solo dígitos y suele tener 6-11; un móvil colombiano
      // empieza por 3 y tiene 10. Se decide por eso en vez de pedir dos campos.
      const soloDigitos = t.replace(/\D/g, '');
      const pareceMovil = soloDigitos.length >= 10 && /(^|57)3/.test(soloDigitos);
      this.resultado.set(pareceMovil
        ? await this.api.historicoPersona(undefined, t)
        : await this.api.historicoPersona(t, undefined));
      this.buscado.set(true);
    } catch (err) {
      this.error.set(explicarError(err));
      this.resultado.set(null);
    } finally {
      this.buscando.set(false);
    }
  }

  claseEnvio(e: string): string { return claseEstadoEnvio(e); }
  etiquetaEnvio(e: string): string { return ETIQUETA_ENVIO[e] ?? e; }
  etiquetaMotivo(m: string | null): string | null { return m ? (ETIQUETA_MOTIVO[m] ?? m) : null; }
}
