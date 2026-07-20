output "overlay_bucket" { value = aws_s3_bucket.overlays.bucket }
output "traces_raw_bucket" { value = aws_s3_bucket.traces_raw.bucket }
output "traces_bucket" { value = aws_s3_bucket.traces.bucket }
