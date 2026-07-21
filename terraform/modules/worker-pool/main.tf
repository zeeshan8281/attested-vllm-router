resource "aws_security_group" "worker" {
  name   = "${var.name_prefix}-worker-${var.benchmark}"
  vpc_id = var.vpc_id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_launch_template" "this" {
  name_prefix   = "${var.name_prefix}-worker-${var.benchmark}-"
  image_id      = var.ami_id
  instance_type = var.instance_type
  iam_instance_profile {
    name = var.instance_profile_name
  }
  vpc_security_group_ids = [aws_security_group.worker.id]
  user_data = base64encode(replace(replace(replace(replace(replace(replace(
    file("${path.module}/../../../infra/worker/bootstrap.sh"),
    "__REGION__", var.region),
    "__API_BASE__", var.api_base),
    "__QUEUE_URL__", var.queue_url),
    "__OVERLAY_BUCKET__", var.overlay_bucket),
    "__TRACES_RAW_BUCKET__", var.traces_raw_bucket),
  "__SECRET_PREFIX__", var.secret_prefix))
}

resource "aws_autoscaling_group" "this" {
  name                = "${var.name_prefix}-worker-${var.benchmark}"
  min_size            = var.min_size
  max_size            = var.max_size
  desired_capacity    = var.min_size
  vpc_zone_identifier = var.private_subnet_ids
  launch_template {
    id      = aws_launch_template.this.id
    version = "$Latest"
  }
  tag {
    key                 = "benchmark"
    value               = var.benchmark
    propagate_at_launch = true
  }
}

resource "aws_autoscaling_policy" "queue_depth" {
  name                   = "${var.name_prefix}-worker-${var.benchmark}-queue"
  autoscaling_group_name = aws_autoscaling_group.this.name
  policy_type            = "TargetTrackingScaling"
  target_tracking_configuration {
    customized_metric_specification {
      metric_name = "ApproximateNumberOfMessagesVisible"
      namespace   = "AWS/SQS"
      statistic   = "Average"
      metric_dimension {
        name  = "QueueName"
        value = var.queue_name
      }
    }
    target_value = 5
  }
}
