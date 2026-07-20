output "api_task_role_arn" { value = aws_iam_role.api_task.arn }
output "api_execution_role_arn" { value = aws_iam_role.api_execution.arn }
output "worker_instance_profile_name" { value = aws_iam_instance_profile.worker.name }
output "worker_role_arn" { value = aws_iam_role.worker.arn }
