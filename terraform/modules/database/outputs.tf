output "cluster_endpoint" { value = aws_rds_cluster.this.endpoint }
output "security_group_id" { value = aws_security_group.db.id }
output "secret_arn" { value = aws_rds_cluster.this.master_user_secret[0].secret_arn }
