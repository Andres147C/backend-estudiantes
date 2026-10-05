import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { Usuario } from '../../usuarios/entities/usuario.entity';

// Misma tabla `token_session` que usa backend-login. Validar contra ella
// aqui es lo que hace que cerrar sesion en un proyecto cierre la sesion
// tambien en el otro (comparten la fuente de verdad: guanabana3).
@Entity('token_session')
export class TokenSession {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Usuario, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'usuario_id' })
  usuario: Usuario;

  @Column({ length: 512 })
  token_string: string;

  @Column({ type: 'timestamptz' })
  fecha_expiracion: Date;

  @CreateDateColumn({ name: 'creado_at', type: 'timestamptz' })
  creado_at: Date;
}
