import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { BaseAuditEntity } from '../../../shared/entities/base-audit.entity';
import { Company } from '../../companies/entities/company.entity';

@Entity('sites')
@Index('UQ_sites_id_company_id', ['id', 'company_id'], { unique: true })
export class Site extends BaseAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ nullable: true })
  local: string;

  @Column({ nullable: true })
  endereco: string;

  @Column({ nullable: true })
  cidade: string;

  @Column({ nullable: true })
  estado: string;

  @Column({ default: true })
  status: boolean;

  @ManyToOne(() => Company, (company) => company.sites)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Index('IDX_site_company_id', ['company_id'])
  @Column()
  company_id: string;
}
