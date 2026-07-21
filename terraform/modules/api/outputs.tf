output "alb_dns_name" { value = aws_lb.this.dns_name }
output "service_security_group_id" { value = aws_security_group.service.id }
output "cluster_arn" { value = aws_ecs_cluster.this.arn }
output "service_name" { value = aws_ecs_service.this.name }
output "task_definition_arn" { value = aws_ecs_task_definition.this.arn }
