resource "aws_sqs_queue" "dlq" {
  for_each                  = toset(var.benchmarks)
  name                      = "${var.name_prefix}-${each.value}-dlq"
  message_retention_seconds = 1209600
}

resource "aws_sqs_queue" "this" {
  for_each                   = toset(var.benchmarks)
  name                       = "${var.name_prefix}-${each.value}"
  visibility_timeout_seconds = 3600
  receive_wait_time_seconds  = 20
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.value].arn
    maxReceiveCount     = 3
  })
}
